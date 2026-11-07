package config

import "testing"

func TestOSSConfigUsesRootEnvAndSeparatesFields(t *testing.T) {
	writeEnvFile(t, "ASSET_STORAGE=oss\nOSS_BUCKET=test-assets\nOSS_REGION=cn-hangzhou\nOSS_ENDPOINT=oss-cn-hangzhou-internal.aliyuncs.com/\nOSS_ACCESS_KEY_ID=test-key\nOSS_ACCESS_KEY_SECRET=test-secret\n")
	for _, name := range []string{"ASSET_STORAGE", "OSS_BUCKET", "OSS_REGION", "OSS_ENDPOINT", "OSS_ACCESS_KEY_ID", "OSS_ACCESS_KEY_SECRET", "OSS_SESSION_TOKEN", "OSS_PREFIX"} {
		t.Setenv(name, "")
	}
	c := Load()
	if c.AssetStorage != "oss" || c.OSS.Bucket != "test-assets" || c.OSS.Region != "cn-hangzhou" || c.OSS.Endpoint != "https://oss-cn-hangzhou-internal.aliyuncs.com" {
		t.Fatal("OSS config not loaded correctly")
	}
	if err := c.OSS.Validate(); err != nil {
		t.Fatal(err)
	}
	t.Setenv("OSS_REGION", "cn-beijing")
	if err := Load().OSS.Validate(); err == nil {
		t.Fatal("system env must override file and mismatched region must fail")
	}
}
