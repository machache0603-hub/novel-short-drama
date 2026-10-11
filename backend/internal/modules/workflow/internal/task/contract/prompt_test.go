package contract

import "testing"

func TestInstructionRoundTrip(t *testing.T) {
	for _, tt := range []struct{ name, instruction, prompt, memory string }{
		{"完整", "本任务约束", "提示词\n第二行", MemoryHeader + "(说明)\n- k:v"},
		{"无指令", "", "提示词", MemoryHeader + "(说明)\n- k:v"},
		{"无记忆", "指令", "提示词", ""},
		{"全部为空", "", "", ""},
	} {
		t.Run(tt.name, func(t *testing.T) {
			instruction, prompt := SplitInstruction(BuildInstruction(tt.instruction, tt.prompt, tt.memory))
			if instruction != tt.instruction || prompt != tt.prompt {
				t.Fatalf("提示词协议变化: %q %q", instruction, prompt)
			}
		})
	}
}
