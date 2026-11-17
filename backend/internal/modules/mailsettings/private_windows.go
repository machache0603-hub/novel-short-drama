//go:build windows

package mailsettings

import (
	"fmt"

	"golang.org/x/sys/windows"
)

// restrictToOwner 让保存 SMTP 授权码的文件只允许当前进程用户访问。
// Windows 新建文件会继承父目录的 DACL（例如 Authenticated Users 可修改、Users 可读），
// 因此在写入密钥前改为受保护的显式 DACL：不再继承，且只有一条当前用户的完全控制项。
// 同卷内 Rename 保留这一安全描述符。Unix 上 os.CreateTemp 已创建 0600 文件，无需处理。
func restrictToOwner(path string) error {
	user, err := windows.GetCurrentProcessToken().GetTokenUser()
	if err != nil {
		return fmt.Errorf("read current user: %w", err)
	}
	acl, err := windows.ACLFromEntries([]windows.EXPLICIT_ACCESS{{
		AccessPermissions: windows.GENERIC_ALL,
		AccessMode:        windows.GRANT_ACCESS,
		Inheritance:       windows.NO_INHERITANCE,
		Trustee: windows.TRUSTEE{
			TrusteeForm:  windows.TRUSTEE_IS_SID,
			TrusteeType:  windows.TRUSTEE_IS_USER,
			TrusteeValue: windows.TrusteeValueFromSID(user.User.Sid),
		},
	}}, nil)
	if err != nil {
		return fmt.Errorf("build private acl: %w", err)
	}
	if err = windows.SetNamedSecurityInfo(path, windows.SE_FILE_OBJECT,
		windows.DACL_SECURITY_INFORMATION|windows.PROTECTED_DACL_SECURITY_INFORMATION, nil, nil, acl, nil); err != nil {
		return fmt.Errorf("restrict file acl: %w", err)
	}
	return nil
}
