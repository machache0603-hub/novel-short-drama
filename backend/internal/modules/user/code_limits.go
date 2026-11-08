package user

import (
	"bytes"
	"context"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"encoding/hex"
	"image"
	"image/color"
	"image/draw"
	"image/png"
	"strings"
	"sync"
	"time"

	"golang.org/x/image/font"
	"golang.org/x/image/font/basicfont"
	"golang.org/x/image/math/fixed"
)

const codeGenericMessage = "如账号有效且符合条件，将收到验证码，请稍后查收"

type codeCounter struct {
	start time.Time
	count int
}
type codeChallenge struct {
	binding string
	digest  [32]byte
	expires time.Time
}
type codeLimits struct {
	mu         sync.Mutex
	counters   map[string]codeCounter
	challenges map[string]codeChallenge
	now        func() time.Time
}

func newCodeLimits() *codeLimits {
	return &codeLimits{counters: map[string]codeCounter{}, challenges: map[string]codeChallenge{}, now: time.Now}
}

type codeRule struct {
	key    string
	window time.Duration
	max    int
}

func (l *codeLimits) count(rule codeRule, now time.Time) int {
	e := l.counters[rule.key]
	if now.Sub(e.start) >= rule.window {
		return 0
	}
	return e.count
}
func (l *codeLimits) take(rules []codeRule, now time.Time) bool {
	for key, e := range l.counters {
		if now.Sub(e.start) >= 24*time.Hour {
			delete(l.counters, key)
		}
	}
	for _, rule := range rules {
		if l.count(rule, now) >= rule.max {
			return false
		}
	}
	if len(l.counters) > 16000 {
		return false
	}
	for _, rule := range rules {
		e := l.counters[rule.key]
		if now.Sub(e.start) >= rule.window {
			e = codeCounter{start: now}
		}
		e.count++
		l.counters[rule.key] = e
	}
	return true
}
func codeBinding(ip, scene, target string) string {
	return limitKey("challenge", ip+"\x00"+scene+"\x00"+strings.ToLower(target))
}

// Hard limits also apply after solving a challenge. All counters are reserved
// atomically, across scenes and before checking account existence or sending.
func (l *codeLimits) allow(req SendCodeReq, target string) error {
	l.mu.Lock()
	defer l.mu.Unlock()
	now := l.now()
	ip, targetKey := limitKey("ip", req.ClientIP), limitKey("target", strings.ToLower(target))
	soft := codeRule{"soft:" + ip, 10 * time.Minute, 3}
	if l.count(soft, now) >= soft.max {
		challenge, ok := l.challenges[req.CaptchaID]
		delete(l.challenges, req.CaptchaID) // One attempt, including incorrect answers.
		digest := sha256.Sum256([]byte(strings.TrimSpace(req.CaptchaAnswer)))
		if !ok || !now.Before(challenge.expires) || challenge.binding != codeBinding(req.ClientIP, req.Scene, target) || subtle.ConstantTimeCompare(digest[:], challenge.digest[:]) != 1 {
			return ErrCodeChallenge
		}
	}
	if !l.take([]codeRule{
		{"minute:" + ip, time.Minute, 10}, {"day:" + ip, 24 * time.Hour, 100},
		{"gap:" + targetKey, time.Minute, 1}, {"day:" + targetKey, 24 * time.Hour, 10},
		{"global-minute", time.Minute, 100}, {"global-day", 24 * time.Hour, 2000},
		{soft.key, soft.window, 10000},
	}, now) {
		return ErrCodeSendLimited
	}
	return nil
}

func (s *service) CodeChallenge(ctx context.Context, req SendCodeReq) (CodeChallengeDTO, error) {
	if err := ctx.Err(); err != nil {
		return CodeChallengeDTO{}, err
	}
	target := strings.TrimSpace(req.Target)
	if _, err := detectKind(target); err != nil {
		return CodeChallengeDTO{}, err
	}
	if req.Scene != "register" && req.Scene != "reset" && req.Scene != "login" {
		return CodeChallengeDTO{}, ErrBadScene
	}
	l := s.codeLimits
	l.mu.Lock()
	defer l.mu.Unlock()
	now := l.now()
	for id, c := range l.challenges {
		if !now.Before(c.expires) {
			delete(l.challenges, id)
		}
	}
	if len(l.challenges) >= 2048 || !l.take([]codeRule{
		{limitKey("challenge-ip", req.ClientIP), time.Minute, 10}, {"challenge-global", time.Minute, 300},
	}, now) {
		return CodeChallengeDTO{}, ErrCodeSendLimited
	}
	var id [24]byte
	if _, err := rand.Read(id[:]); err != nil {
		return CodeChallengeDTO{}, err
	}
	answer := randDigits(6)
	data, err := codeChallengeImage(answer)
	if err != nil {
		return CodeChallengeDTO{}, err
	}
	key := hex.EncodeToString(id[:])
	l.challenges[key] = codeChallenge{binding: codeBinding(req.ClientIP, req.Scene, target), digest: sha256.Sum256([]byte(answer)), expires: now.Add(2 * time.Minute)}
	return CodeChallengeDTO{ID: key, Image: "data:image/png;base64," + base64.StdEncoding.EncodeToString(data)}, nil
}

func codeChallengeImage(answer string) ([]byte, error) {
	img := image.NewRGBA(image.Rect(0, 0, 180, 54))
	draw.Draw(img, img.Bounds(), image.NewUniform(color.RGBA{240, 243, 249, 255}), image.Point{}, draw.Src)
	var noise [1024]byte
	if _, err := rand.Read(noise[:]); err != nil {
		return nil, err
	}
	for i, ch := range answer {
		glyph := image.NewRGBA(image.Rect(0, 0, 9, 16))
		d := font.Drawer{Dst: glyph, Src: image.NewUniform(color.RGBA{35 + noise[i]%50, 35 + noise[i+6]%60, 80 + noise[i+12]%70, 255}), Face: basicfont.Face7x13, Dot: fixed.P(0, 12)}
		d.DrawString(string(ch))
		for y := 0; y < 16; y++ {
			for x := 0; x < 9; x++ {
				c := glyph.RGBAAt(x, y)
				if c.A == 0 {
					continue
				}
				px, py := 8+i*27+x*3, 5+int(noise[i+18]%6)+y*2
				draw.Draw(img, image.Rect(px, py, px+3, py+2), image.NewUniform(c), image.Point{}, draw.Src)
			}
		}
	}
	for i := 24; i+2 < len(noise); i += 3 {
		img.Set(int(noise[i])%180, int(noise[i+1])%54, color.RGBA{noise[i+2], 140, 170, 180})
	}
	var out bytes.Buffer
	err := png.Encode(&out, img)
	return out.Bytes(), err
}
