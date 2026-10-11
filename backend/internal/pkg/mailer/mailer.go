// Package mailer 极简 SMTP 发信(标准库实现,支持 465 隐式 TLS 与 587 STARTTLS)。
// 与业务无关的通用库:调用方给什么内容就发什么,不感知验证码等业务概念。
package mailer

import (
	"context"
	"crypto/tls"
	"encoding/base64"
	"fmt"
	"net"
	"net/smtp"
	"time"
)

// Config SMTP 连接与发件人配置。
type Config struct {
	Host     string
	Port     string // 465 走隐式 TLS,其余端口走 STARTTLS
	User     string // 发件邮箱账号(同时作为信封发件人)
	Pass     string // SMTP 授权码
	FromName string // 发件人显示名
}

const dialTimeout = 10 * time.Second

// Send 发送一封 HTML 邮件。ctx 仅约束建连阶段;整体另有 30s 兜底超时。
func Send(ctx context.Context, cfg Config, to, subject, htmlBody string) error {
	addr := net.JoinHostPort(cfg.Host, cfg.Port)
	dialer := &net.Dialer{Timeout: dialTimeout}

	var conn net.Conn
	var err error
	if cfg.Port == "465" {
		conn, err = tls.DialWithDialer(dialer, "tcp", addr, &tls.Config{ServerName: cfg.Host})
	} else {
		conn, err = dialer.DialContext(ctx, "tcp", addr)
	}
	if err != nil {
		return fmt.Errorf("dial smtp %s: %w", addr, err)
	}
	// 整体兜底超时:SMTP 对话不至于悬死
	_ = conn.SetDeadline(time.Now().Add(30 * time.Second))

	c, err := smtp.NewClient(conn, cfg.Host)
	if err != nil {
		_ = conn.Close()
		return fmt.Errorf("smtp handshake: %w", err)
	}
	defer func() { _ = c.Close() }()

	if cfg.Port != "465" {
		if ok, _ := c.Extension("STARTTLS"); ok {
			if err := c.StartTLS(&tls.Config{ServerName: cfg.Host}); err != nil {
				return fmt.Errorf("smtp starttls: %w", err)
			}
		} else {
			return fmt.Errorf("smtp server must support STARTTLS")
		}
	}
	if err := c.Auth(smtp.PlainAuth("", cfg.User, cfg.Pass, cfg.Host)); err != nil {
		return fmt.Errorf("smtp auth: %w", err)
	}
	if err := c.Mail(cfg.User); err != nil {
		return fmt.Errorf("smtp mail from: %w", err)
	}
	if err := c.Rcpt(to); err != nil {
		return fmt.Errorf("smtp rcpt to: %w", err)
	}
	w, err := c.Data()
	if err != nil {
		return fmt.Errorf("smtp data: %w", err)
	}
	msg := buildMessage(cfg, to, subject, htmlBody)
	if _, err := w.Write([]byte(msg)); err != nil {
		return fmt.Errorf("smtp write body: %w", err)
	}
	if err := w.Close(); err != nil {
		return fmt.Errorf("smtp close body: %w", err)
	}
	return c.Quit()
}

// buildMessage 组装 RFC 5322 邮件:中文主题与显示名用 RFC 2047 Base64 编码。
func buildMessage(cfg Config, to, subject, htmlBody string) string {
	from := cfg.User
	if cfg.FromName != "" {
		from = fmt.Sprintf("%s <%s>", encodeWord(cfg.FromName), cfg.User)
	}
	return fmt.Sprintf(
		"From: %s\r\nTo: <%s>\r\nSubject: %s\r\nDate: %s\r\nMIME-Version: 1.0\r\nContent-Type: text/html; charset=utf-8\r\nContent-Transfer-Encoding: base64\r\n\r\n%s\r\n",
		from, to, encodeWord(subject), time.Now().Format(time.RFC1123Z),
		wrapBase64(htmlBody),
	)
}

func encodeWord(s string) string {
	return "=?UTF-8?B?" + base64.StdEncoding.EncodeToString([]byte(s)) + "?="
}

// wrapBase64 正文按 76 列折行(RFC 2045)。
func wrapBase64(s string) string {
	enc := base64.StdEncoding.EncodeToString([]byte(s))
	var out []byte
	for len(enc) > 76 {
		out = append(out, enc[:76]...)
		out = append(out, '\r', '\n')
		enc = enc[76:]
	}
	return string(append(out, enc...))
}
