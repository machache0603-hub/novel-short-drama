//go:build windows

package mailsettings

import (
	"os"
	"path/filepath"
	"testing"
	"unsafe"

	"golang.org/x/sys/windows"
)

// assertOwnerOnly 读取文件实际 DACL：必须受保护（不继承父目录），且每一项都只授予当前进程用户。
// 不使用 os.FileMode：Windows 上 Mode().Perm() 不反映访问控制。
func assertOwnerOnly(t *testing.T, path string) {
	t.Helper()
	sd, err := windows.GetNamedSecurityInfo(path, windows.SE_FILE_OBJECT, windows.DACL_SECURITY_INFORMATION)
	if err != nil {
		t.Fatal(err)
	}
	control, _, err := sd.Control()
	if err != nil {
		t.Fatal(err)
	}
	if control&windows.SE_DACL_PROTECTED == 0 {
		t.Fatal("DACL 未受保护，仍会继承父目录的访问项")
	}
	dacl, _, err := sd.DACL()
	if err != nil {
		t.Fatal(err)
	}
	if dacl == nil {
		t.Fatal("空 DACL 等于允许所有人访问")
	}
	user, err := windows.GetCurrentProcessToken().GetTokenUser()
	if err != nil {
		t.Fatal(err)
	}
	if dacl.AceCount == 0 {
		t.Fatal("DACL 没有任何访问项，当前用户也无法读取")
	}
	for i := uint32(0); i < uint32(dacl.AceCount); i++ {
		var ace *windows.ACCESS_ALLOWED_ACE
		if err = windows.GetAce(dacl, i, &ace); err != nil {
			t.Fatal(err)
		}
		if ace.Header.AceType != windows.ACCESS_ALLOWED_ACE_TYPE {
			t.Fatalf("第 %d 项不是允许项：type=%d", i, ace.Header.AceType)
		}
		if ace.Header.AceFlags&windows.INHERITED_ACE != 0 {
			t.Fatalf("第 %d 项来自继承", i)
		}
		sid := (*windows.SID)(unsafe.Pointer(&ace.SidStart))
		if !sid.Equals(user.User.Sid) {
			t.Fatalf("第 %d 项授予了其他账户 %s", i, sid.String())
		}
	}
}

// grantEveryoneInheritable 给目录加上可继承的 Everyone 读取项，模拟数据目录对其他本机账户开放的情况。
func grantEveryoneInheritable(t *testing.T, dir string) {
	t.Helper()
	everyone, err := windows.CreateWellKnownSid(windows.WinWorldSid)
	if err != nil {
		t.Fatal(err)
	}
	sd, err := windows.GetNamedSecurityInfo(dir, windows.SE_FILE_OBJECT, windows.DACL_SECURITY_INFORMATION)
	if err != nil {
		t.Fatal(err)
	}
	current, _, err := sd.DACL()
	if err != nil {
		t.Fatal(err)
	}
	acl, err := windows.ACLFromEntries([]windows.EXPLICIT_ACCESS{{
		AccessPermissions: windows.GENERIC_READ,
		AccessMode:        windows.GRANT_ACCESS,
		Inheritance:       windows.SUB_CONTAINERS_AND_OBJECTS_INHERIT,
		Trustee:           windows.TRUSTEE{TrusteeForm: windows.TRUSTEE_IS_SID, TrusteeType: windows.TRUSTEE_IS_WELL_KNOWN_GROUP, TrusteeValue: windows.TrusteeValueFromSID(everyone)},
	}}, current)
	if err != nil {
		t.Fatal(err)
	}
	if err = windows.SetNamedSecurityInfo(dir, windows.SE_FILE_OBJECT, windows.DACL_SECURITY_INFORMATION, nil, nil, acl, nil); err != nil {
		t.Fatal(err)
	}
}

// 数据目录对 Everyone 开放且可继承时，保存出的 SMTP 文件仍只允许当前用户访问；对照文件确认目录确实会向新文件继承该项。
func TestWindowsPrivateFileIgnoresInheritedDirectoryAccess(t *testing.T) {
	dir := filepath.Join(t.TempDir(), "data")
	if err := os.Mkdir(dir, 0700); err != nil {
		t.Fatal(err)
	}
	grantEveryoneInheritable(t, dir)
	control := filepath.Join(dir, "control.txt")
	if err := os.WriteFile(control, []byte("x"), 0600); err != nil {
		t.Fatal(err)
	}
	if !hasInheritedEveryone(t, control) {
		t.Fatal("对照文件没有继承 Everyone 项，无法证明目录继承场景")
	}
	repo := repository{path: filepath.Join(dir, "smtp-settings.json")}
	if err := repo.save(settings{Enabled: true}); err != nil {
		t.Fatal(err)
	}
	assertOwnerOnly(t, repo.path)
	if _, err := repo.load(); err != nil {
		t.Fatal("当前用户必须仍能读取：", err)
	}
	// 覆盖已有的宽权限文件时，新文件替换旧文件并保持仅本人可访问。
	if err := repo.save(settings{Enabled: false}); err != nil {
		t.Fatal(err)
	}
	assertOwnerOnly(t, repo.path)
}

func hasInheritedEveryone(t *testing.T, path string) bool {
	t.Helper()
	everyone, _ := windows.CreateWellKnownSid(windows.WinWorldSid)
	sd, err := windows.GetNamedSecurityInfo(path, windows.SE_FILE_OBJECT, windows.DACL_SECURITY_INFORMATION)
	if err != nil {
		t.Fatal(err)
	}
	dacl, _, err := sd.DACL()
	if err != nil || dacl == nil {
		t.Fatal("读取对照文件 DACL 失败", err)
	}
	for i := uint32(0); i < uint32(dacl.AceCount); i++ {
		var ace *windows.ACCESS_ALLOWED_ACE
		if windows.GetAce(dacl, i, &ace) == nil && (*windows.SID)(unsafe.Pointer(&ace.SidStart)).Equals(everyone) {
			return true
		}
	}
	return false
}
