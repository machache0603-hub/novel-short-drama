package remote

import (
	"backend/internal/pkg/errs"

	"context"
	"crypto/rand"
	"encoding/hex"
	"fmt"
	"io"
	"log/slog"
	"net"
	"path"
	"sort"
	"strings"
	"sync"
	"time"

	"backend/internal/pkg/ctxutil"
	"backend/internal/pkg/netguard"

	"github.com/pkg/sftp"
	"golang.org/x/crypto/ssh"
	"golang.org/x/crypto/ssh/knownhosts"
)

const (
	maxReadSize   = 2 << 20   // 在线编辑读取上限 2MB
	maxUploadSize = 200 << 20 // 单文件上传上限 200MB
	sessionIdle   = 45 * time.Minute
	connTimeout   = 10 * time.Second
	searchMaxFile = 300
	searchMaxHits = 50
)

// Service 远程服务器(SSH/SFTP)模块对外能力。
type Service interface {
	Connect(ctx context.Context, req ConnectReq) (SessionDTO, error)
	Status(ctx context.Context, sid string) (SessionDTO, error)
	Disconnect(ctx context.Context, sid string) error
	List(ctx context.Context, sid, dir string) ([]EntryDTO, error)
	Read(ctx context.Context, sid, p string) (string, error)
	ReadRaw(ctx context.Context, sid, p string) ([]byte, EntryDTO, error)
	Write(ctx context.Context, sid, p, content string) error
	Mkdir(ctx context.Context, sid, p string) error
	Rename(ctx context.Context, sid, from, to string) error
	Copy(ctx context.Context, sid, from, toDir string) (EntryDTO, error)
	Remove(ctx context.Context, sid, p string) error
	Upload(ctx context.Context, sid, dir string, files []UploadFile) ([]EntryDTO, error)
	Search(ctx context.Context, sid, root, q string) ([]SearchHit, error)
	Close()
}

// UploadFile 一个待上传文件(RelPath 相对目标目录,可含子目录层级)。
type UploadFile struct {
	RelPath string
	Data    []byte
}

type session struct {
	dto      SessionDTO
	ownerID  int64
	ssh      *ssh.Client
	sftp     *sftp.Client
	lastUsed time.Time
}

type service struct {
	logger *slog.Logger
	cfg    Config

	mu       sync.Mutex
	sessions map[string]*session
	pending  map[int64]int
	stopOnce sync.Once
	stopCh   chan struct{}
	doneCh   chan struct{}
}

// Config 远程连接的安全边界，由 main.go 从集中配置转换注入。
type Config struct {
	KnownHosts      string
	AllowPrivate    bool
	InsecureHostKey bool
}

func newService(logger *slog.Logger, configs ...Config) *service {
	var cfg Config
	if len(configs) > 0 {
		cfg = configs[0]
	}
	return &service{
		logger: logger, cfg: cfg, sessions: map[string]*session{}, pending: map[int64]int{},
		stopCh: make(chan struct{}), doneCh: make(chan struct{}),
	}
}

// startJanitor 定时回收闲置连接。仅模块组装时启动，便于 service 单测保持确定性。
func (s *service) startJanitor() {
	go func() {
		defer close(s.doneCh)
		ticker := time.NewTicker(time.Minute)
		defer ticker.Stop()
		for {
			select {
			case now := <-ticker.C:
				s.mu.Lock()
				s.sweepLocked(now)
				s.mu.Unlock()
			case <-s.stopCh:
				return
			}
		}
	}()
}

// Close 停止回收协程并关闭所有 SSH/SFTP 连接，供进程优雅退出调用。
func (s *service) Close() {
	s.stopOnce.Do(func() {
		close(s.stopCh)
		<-s.doneCh
		s.mu.Lock()
		defer s.mu.Unlock()
		for id, sess := range s.sessions {
			closeSession(sess)
			delete(s.sessions, id)
		}
	})
}

/* ---------- 会话管理 ---------- */

func (s *service) Connect(ctx context.Context, req ConnectReq) (SessionDTO, error) {
	host := strings.TrimSpace(req.Host)
	user := strings.TrimSpace(req.User)
	if host == "" || user == "" || (strings.TrimSpace(req.Password) == "" && strings.TrimSpace(req.PrivateKey) == "") {
		return SessionDTO{}, ErrInvalidReq
	}
	port := req.Port
	if port <= 0 {
		port = 22
	}
	if port > 65535 {
		return SessionDTO{}, ErrInvalidReq
	}
	ownerID := remoteOwnerID(ctx)
	if ownerID == 0 {
		return SessionDTO{}, ErrSession
	}
	if !s.reserveConnection(ownerID) {
		return SessionDTO{}, ErrSessionLimit
	}
	defer s.releaseConnection(ownerID)

	auth := []ssh.AuthMethod{}
	if key := strings.TrimSpace(req.PrivateKey); key != "" {
		signer, err := ssh.ParsePrivateKey([]byte(key))
		if err != nil {
			if strings.Contains(err.Error(), "passphrase") {
				return SessionDTO{}, connectErr("私钥有密码保护,请改用无密码短语的私钥或用密码登录")
			}
			return SessionDTO{}, connectErr("私钥格式无法解析:" + shortErr(err))
		}
		auth = append(auth, ssh.PublicKeys(signer))
	}
	if pw := req.Password; pw != "" {
		auth = append(auth, ssh.Password(pw))
	}

	addr := net.JoinHostPort(host, fmt.Sprintf("%d", port))
	dialAddr, err := resolveDialAddress(ctx, host, port, s.cfg.AllowPrivate)
	if err != nil {
		return SessionDTO{}, err
	}
	hostKeyCallback, err := s.hostKeyCallback()
	if err != nil {
		return SessionDTO{}, err
	}
	cfg := &ssh.ClientConfig{
		User:            user,
		Auth:            auth,
		HostKeyCallback: hostKeyCallback,
		Timeout:         connTimeout,
	}
	rawConn, err := (&net.Dialer{Timeout: connTimeout}).DialContext(ctx, "tcp", dialAddr)
	if err != nil {
		s.logger.Warn("远程服务器连接失败",
			slog.String("server", addr), slog.String("user", user), slog.Any("err", err))
		return SessionDTO{}, connectErr(explainDial(addr, err))
	}
	_ = rawConn.SetDeadline(time.Now().Add(connTimeout))
	stopCancel := context.AfterFunc(ctx, func() { _ = rawConn.Close() })
	defer stopCancel()
	sshConn, chans, reqs, err := ssh.NewClientConn(rawConn, addr, cfg)
	if err != nil {
		_ = rawConn.Close()
		return SessionDTO{}, connectErr("SSH 握手失败:" + shortErr(err))
	}
	client := ssh.NewClient(sshConn, chans, reqs)
	ftp, err := sftp.NewClient(client)
	if err != nil {
		_ = client.Close()
		s.logger.Warn("SFTP 子系统启动失败", slog.String("server", addr), slog.Any("err", err))
		return SessionDTO{}, connectErr("SSH 登录成功,但服务器未启用 SFTP 子系统(请检查 sshd_config 的 Subsystem sftp)")
	}
	root, err := ftp.Getwd()
	if err != nil || root == "" {
		root = "/"
	}
	if ctx.Err() != nil || !stopCancel() {
		_ = ftp.Close()
		_ = client.Close()
		return SessionDTO{}, ctx.Err()
	}
	_ = rawConn.SetDeadline(time.Time{})

	sess := &session{
		dto: SessionDTO{
			ID: "rs_" + randHex(6), Server: addr, User: user, Root: root,
		},
		ownerID: ownerID, ssh: client, sftp: ftp, lastUsed: time.Now(),
	}
	s.mu.Lock()
	select {
	case <-s.stopCh:
		s.mu.Unlock()
		closeSession(sess)
		return SessionDTO{}, ErrSession
	default:
	}
	s.sweepLocked(time.Now())
	s.sessions[sess.dto.ID] = sess
	s.mu.Unlock()
	s.logger.Info("远程服务器已连接", slog.String("server", addr), slog.String("user", user))
	return sess.dto, nil
}

// Count both live sessions and concurrent handshakes before opening sockets.
func (s *service) reserveConnection(ownerID int64) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	select {
	case <-s.stopCh:
		return false
	default:
	}
	s.sweepLocked(time.Now())
	count := s.pending[ownerID]
	for _, sess := range s.sessions {
		if sess.ownerID == ownerID {
			count++
		}
	}
	if count >= 3 {
		return false
	}
	if s.pending == nil {
		s.pending = make(map[int64]int)
	}
	s.pending[ownerID]++
	return true
}

func (s *service) releaseConnection(ownerID int64) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.pending[ownerID]--
	if s.pending[ownerID] <= 0 {
		delete(s.pending, ownerID)
	}
}

func remoteOwnerID(ctx context.Context) int64 {
	if u, ok := ctxutil.CurrentUser(ctx); ok && u.ID > 0 {
		return u.ID
	}
	return 0
}

func (s *service) hostKeyCallback() (ssh.HostKeyCallback, error) {
	if s.cfg.InsecureHostKey {
		s.logger.Warn("远程 SSH 已启用不安全的主机指纹跳过，仅限本地开发")
		return ssh.InsecureIgnoreHostKey(), nil
	}
	if strings.TrimSpace(s.cfg.KnownHosts) == "" {
		return nil, ErrHostKey
	}
	cb, err := knownhosts.New(s.cfg.KnownHosts)
	if err != nil {
		return nil, fmt.Errorf("load known_hosts: %w", err)
	}
	return cb, nil
}

func resolveDialAddress(ctx context.Context, host string, port int, allowPrivate bool) (string, error) {
	addresses, err := net.DefaultResolver.LookupIPAddr(ctx, host)
	if err != nil || len(addresses) == 0 {
		return "", connectErr("无法解析服务器地址")
	}
	for _, address := range addresses {
		if !allowPrivate && !isPublicRemoteIP(address.IP) {
			continue
		}
		return net.JoinHostPort(address.IP.String(), fmt.Sprintf("%d", port)), nil
	}
	return "", ErrHostBlocked
}

func isPublicRemoteIP(ip net.IP) bool {
	return netguard.IsPublicIP(ip)
}

// sweepLocked 清理闲置过期的会话(调用方持锁)。
func (s *service) sweepLocked(now time.Time) {
	for id, sess := range s.sessions {
		if now.Sub(sess.lastUsed) > sessionIdle {
			closeSession(sess)
			delete(s.sessions, id)
		}
	}
}

func closeSession(sess *session) {
	if sess == nil {
		return
	}
	if sess.sftp != nil {
		_ = sess.sftp.Close()
	}
	if sess.ssh != nil {
		_ = sess.ssh.Close()
	}
}

func (s *service) get(ctx context.Context, sid string) (*session, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	sess, ok := s.sessions[sid]
	if !ok || sess.ownerID != remoteOwnerID(ctx) {
		return nil, ErrSession
	}
	if time.Since(sess.lastUsed) > sessionIdle {
		closeSession(sess)
		delete(s.sessions, sid)
		return nil, ErrSession
	}
	sess.lastUsed = time.Now()
	return sess, nil
}

func (s *service) Status(ctx context.Context, sid string) (SessionDTO, error) {
	sess, err := s.get(ctx, sid)
	if err != nil {
		return SessionDTO{}, err
	}
	// 轻量探活:会话可能被服务器端断开
	if _, err := sess.sftp.Getwd(); err != nil {
		_ = s.Disconnect(ctx, sid)
		return SessionDTO{}, ErrSession
	}
	return sess.dto, nil
}

func (s *service) Disconnect(ctx context.Context, sid string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if sess, ok := s.sessions[sid]; ok && sess.ownerID == remoteOwnerID(ctx) {
		closeSession(sess)
		delete(s.sessions, sid)
	}
	return nil
}

/* ---------- 文件操作 ---------- */

func (s *service) List(ctx context.Context, sid, dir string) ([]EntryDTO, error) {
	sess, err := s.get(ctx, sid)
	if err != nil {
		return nil, err
	}
	dir, err = cleanRemotePath(dir)
	if err != nil {
		return nil, err
	}
	infos, err := sess.sftp.ReadDir(dir)
	if err != nil {
		return nil, wrapRemote("读取目录", err)
	}
	out := []EntryDTO{}
	for _, fi := range infos {
		if strings.HasPrefix(fi.Name(), ".") {
			continue
		}
		out = append(out, EntryDTO{
			Name: fi.Name(), Path: path.Join(dir, fi.Name()),
			IsDir: fi.IsDir(), Size: fi.Size(),
			UpdatedAt: fi.ModTime().Format(time.RFC3339),
		})
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].IsDir != out[j].IsDir {
			return out[i].IsDir
		}
		return out[i].Name < out[j].Name
	})
	return out, nil
}

func (s *service) Read(ctx context.Context, sid, p string) (string, error) {
	data, _, err := s.readAll(ctx, sid, p, maxReadSize)
	if err != nil {
		return "", err
	}
	return string(data), nil
}

func (s *service) ReadRaw(ctx context.Context, sid, p string) ([]byte, EntryDTO, error) {
	return s.readAll(ctx, sid, p, maxUploadSize)
}

func (s *service) readAll(ctx context.Context, sid, p string, limit int64) ([]byte, EntryDTO, error) {
	sess, err := s.get(ctx, sid)
	if err != nil {
		return nil, EntryDTO{}, err
	}
	p, err = cleanRemotePath(p)
	if err != nil {
		return nil, EntryDTO{}, err
	}
	fi, err := sess.sftp.Stat(p)
	if err != nil {
		return nil, EntryDTO{}, wrapRemote("读取文件", err)
	}
	if fi.IsDir() {
		return nil, EntryDTO{}, ErrPath
	}
	if fi.Size() > limit {
		return nil, EntryDTO{}, ErrTooLarge
	}
	f, err := sess.sftp.Open(p)
	if err != nil {
		return nil, EntryDTO{}, wrapRemote("读取文件", err)
	}
	defer func() { _ = f.Close() }()
	data, err := io.ReadAll(io.LimitReader(f, limit+1))
	if err != nil {
		return nil, EntryDTO{}, wrapRemote("读取文件", err)
	}
	dto := EntryDTO{
		Name: path.Base(p), Path: p, Size: fi.Size(),
		UpdatedAt: fi.ModTime().Format(time.RFC3339),
	}
	return data, dto, nil
}

func (s *service) Write(ctx context.Context, sid, p, content string) error {
	sess, err := s.get(ctx, sid)
	if err != nil {
		return err
	}
	p, err = cleanRemotePath(p)
	if err != nil {
		return err
	}
	return writeFile(sess.sftp, p, []byte(content))
}

func writeFile(c *sftp.Client, p string, data []byte) error {
	if dir := path.Dir(p); dir != "/" && dir != "." {
		if err := c.MkdirAll(dir); err != nil {
			return wrapRemote("创建目录", err)
		}
	}
	f, err := c.Create(p)
	if err != nil {
		return wrapRemote("写入文件", err)
	}
	if _, err := f.Write(data); err != nil {
		_ = f.Close()
		return wrapRemote("写入文件", err)
	}
	if err := f.Close(); err != nil {
		return wrapRemote("写入文件", err)
	}
	return nil
}

func (s *service) Mkdir(ctx context.Context, sid, p string) error {
	sess, err := s.get(ctx, sid)
	if err != nil {
		return err
	}
	p, err = cleanRemotePath(p)
	if err != nil {
		return err
	}
	if err := sess.sftp.MkdirAll(p); err != nil {
		return wrapRemote("创建目录", err)
	}
	return nil
}

func (s *service) Rename(ctx context.Context, sid, from, to string) error {
	sess, err := s.get(ctx, sid)
	if err != nil {
		return err
	}
	if from, err = cleanRemotePath(from); err != nil {
		return err
	}
	if to, err = cleanRemotePath(to); err != nil {
		return err
	}
	if dir := path.Dir(to); dir != "/" && dir != "." {
		if err := sess.sftp.MkdirAll(dir); err != nil {
			return wrapRemote("创建目录", err)
		}
	}
	if err := sess.sftp.Rename(from, to); err != nil {
		return wrapRemote("移动/重命名", err)
	}
	return nil
}

// Copy 服务器端复制:from 复制到 toDir 下,保留文件名,重名自动加序号。
func (s *service) Copy(ctx context.Context, sid, from, toDir string) (EntryDTO, error) {
	sess, err := s.get(ctx, sid)
	if err != nil {
		return EntryDTO{}, err
	}
	if from, err = cleanRemotePath(from); err != nil {
		return EntryDTO{}, err
	}
	if toDir, err = cleanRemotePath(toDir); err != nil {
		return EntryDTO{}, err
	}
	data, _, err := s.readAll(ctx, sid, from, maxUploadSize)
	if err != nil {
		return EntryDTO{}, err
	}
	target := freeRemotePath(sess.sftp, path.Join(toDir, path.Base(from)))
	if err := writeFile(sess.sftp, target, data); err != nil {
		return EntryDTO{}, err
	}
	return EntryDTO{Name: path.Base(target), Path: target, Size: int64(len(data)), UpdatedAt: time.Now().Format(time.RFC3339)}, nil
}

func (s *service) Remove(ctx context.Context, sid, p string) error {
	sess, err := s.get(ctx, sid)
	if err != nil {
		return err
	}
	p, err = cleanRemotePath(p)
	if err != nil {
		return err
	}
	fi, err := sess.sftp.Stat(p)
	if err != nil {
		return wrapRemote("删除", err)
	}
	if !fi.IsDir() {
		if err := sess.sftp.Remove(p); err != nil {
			return wrapRemote("删除", err)
		}
		return nil
	}
	// 目录:先收集子树,文件全删后目录倒序删
	var files, dirs []string
	walker := sess.sftp.Walk(p)
	for walker.Step() {
		if walker.Err() != nil {
			continue
		}
		if walker.Stat().IsDir() {
			dirs = append(dirs, walker.Path())
		} else {
			files = append(files, walker.Path())
		}
	}
	for _, f := range files {
		if err := sess.sftp.Remove(f); err != nil {
			return wrapRemote("删除", err)
		}
	}
	for i := len(dirs) - 1; i >= 0; i-- {
		if err := sess.sftp.RemoveDirectory(dirs[i]); err != nil {
			return wrapRemote("删除", err)
		}
	}
	return nil
}

func (s *service) Upload(ctx context.Context, sid, dir string, files []UploadFile) ([]EntryDTO, error) {
	sess, err := s.get(ctx, sid)
	if err != nil {
		return nil, err
	}
	dir, err = cleanRemotePath(dir)
	if err != nil {
		return nil, err
	}
	out := []EntryDTO{}
	for _, f := range files {
		if int64(len(f.Data)) > maxUploadSize {
			return nil, ErrTooLarge
		}
		rel := strings.Trim(strings.ReplaceAll(f.RelPath, "\\", "/"), "/")
		if rel == "" || strings.Contains(rel, "..") {
			return nil, ErrPath
		}
		target := freeRemotePath(sess.sftp, path.Join(dir, rel))
		if err := writeFile(sess.sftp, target, f.Data); err != nil {
			return nil, err
		}
		out = append(out, EntryDTO{Name: path.Base(target), Path: target, Size: int64(len(f.Data)), UpdatedAt: time.Now().Format(time.RFC3339)})
	}
	return out, nil
}

// Search 在 root 下递归搜索文本(限可编辑文本文件,有文件数与命中数上限)。
func (s *service) Search(ctx context.Context, sid, root, q string) ([]SearchHit, error) {
	sess, err := s.get(ctx, sid)
	if err != nil {
		return nil, err
	}
	root, err = cleanRemotePath(root)
	if err != nil {
		return nil, err
	}
	q = strings.TrimSpace(q)
	if q == "" {
		return []SearchHit{}, nil
	}
	lower := strings.ToLower(q)
	hits := []SearchHit{}
	scanned := 0
	walker := sess.sftp.Walk(root)
	for walker.Step() {
		if walker.Err() != nil || len(hits) >= searchMaxHits || scanned >= searchMaxFile {
			continue
		}
		fi := walker.Stat()
		name := path.Base(walker.Path())
		if strings.HasPrefix(name, ".") {
			if fi.IsDir() {
				walker.SkipDir()
			}
			continue
		}
		if fi.IsDir() || !isTextFile(name) || fi.Size() > maxReadSize {
			continue
		}
		scanned++
		f, err := sess.sftp.Open(walker.Path())
		if err != nil {
			continue
		}
		data, err := io.ReadAll(io.LimitReader(f, maxReadSize))
		_ = f.Close()
		if err != nil {
			continue
		}
		var matches []string
		for _, line := range strings.Split(string(data), "\n") {
			if len(matches) >= 5 {
				break
			}
			if strings.Contains(strings.ToLower(line), lower) {
				matches = append(matches, strings.TrimSpace(line))
			}
		}
		if len(matches) > 0 {
			hits = append(hits, SearchHit{Path: walker.Path(), Name: name, Matches: matches})
		}
	}
	return hits, nil
}

/* ---------- 工具 ---------- */

// cleanRemotePath 规整远程绝对路径,拒绝任何 .. 路径段(须在 Clean 之前判断,
// 否则 /a/../b 会被消解成 /b 而绕过检查)。
func cleanRemotePath(p string) (string, error) {
	p = strings.TrimSpace(p)
	if p == "" {
		return "", ErrPath
	}
	if !strings.HasPrefix(p, "/") {
		p = "/" + p
	}
	for _, seg := range strings.Split(p, "/") {
		if seg == ".." {
			return "", ErrPath
		}
	}
	return path.Clean(p), nil
}

// freeRemotePath 目标已存在时自动加序号:name.png → name (2).png。
func freeRemotePath(c *sftp.Client, p string) string {
	if _, err := c.Stat(p); err != nil {
		return p
	}
	ext := path.Ext(p)
	stem := strings.TrimSuffix(p, ext)
	for i := 2; ; i++ {
		next := fmt.Sprintf("%s (%d)%s", stem, i, ext)
		if _, err := c.Stat(next); err != nil {
			return next
		}
	}
}

var textExts = map[string]bool{
	".md": true, ".txt": true, ".html": true, ".json": true, ".yaml": true, ".yml": true,
	".go": true, ".ts": true, ".tsx": true, ".js": true, ".css": true, ".py": true, ".sh": true, ".conf": true, ".log": true,
}

func isTextFile(name string) bool {
	return textExts[strings.ToLower(path.Ext(name))]
}

// connectErr 生成带具体原因的连接错误(沿用 80001 错误码,但消息可变)。
func connectErr(reason string) error {
	return errs.New(ErrConnect.Code, "连接失败:"+reason)
}

// explainDial 把底层网络/认证错误翻译成可操作的中文提示。
func explainDial(addr string, err error) string {
	msg := err.Error()
	low := strings.ToLower(msg)
	switch {
	case strings.Contains(low, "unable to authenticate"), strings.Contains(low, "permission denied"):
		return "用户名或密码/密钥不正确,或该账号被服务器拒绝(服务器可能禁用了密码登录,可改用密钥)"
	case strings.Contains(low, "no supported methods remain"):
		return "服务器不接受当前认证方式(常见于禁用了密码登录,请改用密钥登录)"
	case strings.Contains(low, "i/o timeout"), strings.Contains(low, "deadline exceeded"):
		return "连接 " + addr + " 超时:地址/端口不通,或被防火墙、安全组拦截"
	case strings.Contains(low, "connection refused"):
		return addr + " 拒绝连接:该端口没有 SSH 服务(确认 sshd 已启动、端口填对)"
	case strings.Contains(low, "no such host"), strings.Contains(low, "server misbehaving"):
		return "域名解析失败,请检查服务器地址是否写对"
	case strings.Contains(low, "network is unreachable"), strings.Contains(low, "no route to host"):
		return "网络不可达:后端所在机器访问不到 " + addr
	case strings.Contains(low, "handshake failed"):
		return "SSH 握手失败:" + shortErr(err)
	}
	return shortErr(err)
}

func wrapRemote(op string, err error) error {
	return fmt.Errorf("%w:%s %s", ErrRemote, op, shortErr(err))
}

// shortErr 压缩底层错误信息,避免超长堆栈进响应。
func shortErr(err error) string {
	msg := err.Error()
	if len(msg) > 120 {
		msg = msg[:120]
	}
	return msg
}

func randHex(n int) string {
	b := make([]byte, n)
	if _, err := rand.Read(b); err != nil {
		return "fallback"
	}
	return hex.EncodeToString(b)
}
