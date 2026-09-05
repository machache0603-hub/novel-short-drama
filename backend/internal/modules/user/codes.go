package user

import (
	"crypto/rand"
	"math/big"
	"sync"
	"time"
)

const (
	codeTTL       = 10 * time.Minute // 验证码有效期
	codeResendGap = time.Minute      // 同一目标+场景的重发间隔
	codeMaxTries  = 5                // 错误次数上限,超过即作废
)

type codeEntry struct {
	code    string
	sentAt  time.Time
	expires time.Time
	tries   int
}

// codeStore 验证码的内存存放(单实例部署;重启后未使用的验证码作废,重新获取即可)。
type codeStore struct {
	mu  sync.Mutex
	m   map[string]*codeEntry
	now func() time.Time // 可在测试中替换
}

func newCodeStore() *codeStore {
	return &codeStore{m: map[string]*codeEntry{}, now: time.Now}
}

func codeKey(scene, target string) string { return scene + "|" + target }

// issue 生成 6 位验证码;同一目标+场景在重发间隔内再次请求返回 ErrCodeTooOften。
func (s *codeStore) issue(scene, target string) (string, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	now := s.now()
	if e, ok := s.m[codeKey(scene, target)]; ok && now.Sub(e.sentAt) < codeResendGap {
		return "", ErrCodeTooOften
	}
	code := randDigits(6)
	s.m[codeKey(scene, target)] = &codeEntry{code: code, sentAt: now, expires: now.Add(codeTTL)}
	return code, nil
}

// forget 撤销刚签发的验证码(真实发送失败时调用,清掉限频记录让用户可立即重试)。
func (s *codeStore) forget(scene, target string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	delete(s.m, codeKey(scene, target))
}

// verify 校验并消费验证码:成功即作废;累计错 codeMaxTries 次也作废。
func (s *codeStore) verify(scene, target, code string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	e, ok := s.m[codeKey(scene, target)]
	if !ok || s.now().After(e.expires) {
		return ErrCodeInvalid
	}
	if e.code != code {
		e.tries++
		if e.tries >= codeMaxTries {
			delete(s.m, codeKey(scene, target))
		}
		return ErrCodeInvalid
	}
	delete(s.m, codeKey(scene, target))
	return nil
}

func randDigits(n int) string {
	digits := make([]byte, n)
	for i := range digits {
		v, err := rand.Int(rand.Reader, big.NewInt(10))
		if err != nil {
			digits[i] = '0'
			continue
		}
		digits[i] = byte('0' + v.Int64())
	}
	return string(digits)
}
