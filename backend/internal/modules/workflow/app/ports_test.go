package app

import (
	"encoding/json"
	"errors"
	"strings"
	"testing"
)

func TestValidatePortConnections(t *testing.T) {
	ports := func(ids ...string) []PortDTO {
		result := []PortDTO{}
		for _, id := range ids {
			result = append(result, PortDTO{ID: id, Name: id})
		}
		return result
	}
	base := []NodeDTO{{ID: "a", Outputs: ports("story", "image")}, {ID: "b", Inputs: ports("text", "reference")}}
	tests := []struct {
		name  string
		nodes []NodeDTO
		edges []EdgeDTO
		want  error
	}{
		{"指定接口", base, []EdgeDTO{{From: "a", To: "b", FromPort: "story", ToPort: "text"}}, nil},
		{"同一上游多接口", base, []EdgeDTO{{From: "a", To: "b", FromPort: "story", ToPort: "text"}, {From: "a", To: "b", FromPort: "image", ToPort: "reference"}}, nil},
		{"旧接口兼容", []NodeDTO{{ID: "a"}, {ID: "b"}}, []EdgeDTO{{From: "a", To: "b"}}, nil},
		{"视频版本关联", []NodeDTO{{ID: "a", Role: roleVideo}, {ID: "b", Role: roleVideo}}, []EdgeDTO{{From: "a", To: "b", Kind: "version"}}, nil},
		{"版本关联只用于视频", base, []EdgeDTO{{From: "a", To: "b", Kind: "version"}}, ErrInvalidGraph},
		{"未知连线类型", base, []EdgeDTO{{From: "a", To: "b", Kind: "unknown"}}, ErrInvalidGraph},
		{"版本关联禁止环", []NodeDTO{{ID: "a", Role: roleVideo}, {ID: "b", Role: roleVideo}}, []EdgeDTO{{From: "a", To: "b", Kind: "version"}, {From: "b", To: "a", Kind: "version"}}, ErrInvalidGraph},
		{"空接口不恢复默认", []NodeDTO{{ID: "a", Outputs: []PortDTO{}}, {ID: "b"}}, []EdgeDTO{{From: "a", To: "b"}}, ErrInvalidPorts},
		{"无输入无输出也可独立保存", []NodeDTO{{ID: "a", Inputs: []PortDTO{}, Outputs: []PortDTO{}}}, nil, nil},
		{"输出不存在", base, []EdgeDTO{{From: "a", To: "b", FromPort: "gone", ToPort: "text"}}, ErrInvalidPorts},
		{"输入不存在", base, []EdgeDTO{{From: "a", To: "b", FromPort: "story", ToPort: "gone"}}, ErrInvalidPorts},
		{"输入不能作为输出", base, []EdgeDTO{{From: "b", To: "a", FromPort: "text", ToPort: "input"}}, ErrInvalidPorts},
		{"重复接口ID", []NodeDTO{{ID: "a", Inputs: ports("x", "x")}}, nil, ErrInvalidPorts},
		{"接口ID非法字符", []NodeDTO{{ID: "a", Inputs: ports("x/y")}}, nil, ErrInvalidPorts},
		{"空接口名", []NodeDTO{{ID: "a", Inputs: []PortDTO{{ID: "x", Name: "  "}}}}, nil, ErrInvalidPorts},
		{"接口名过长", []NodeDTO{{ID: "a", Inputs: []PortDTO{{ID: "x", Name: strings.Repeat("字", 41)}}}}, nil, ErrInvalidPorts},
		{"接口名含控制字符", []NodeDTO{{ID: "a", Inputs: []PortDTO{{ID: "x", Name: "x\ny"}}}}, nil, ErrInvalidPorts},
		{"接口位置非法", []NodeDTO{{ID: "a", Inputs: []PortDTO{{ID: "x", Name: "输入", Side: "center"}}}}, nil, ErrInvalidPorts},
		{"接口过多", []NodeDTO{{ID: "a", Inputs: ports("a", "b", "c", "d", "e", "f", "g", "h", "i")}}, nil, ErrInvalidPorts},
		{"重复同一连线", base, []EdgeDTO{{From: "a", To: "b", FromPort: "story", ToPort: "text"}, {From: "a", To: "b", FromPort: "story", ToPort: "text"}}, ErrInvalidGraph},
		{"旧连线和显式首接口重复", base, []EdgeDTO{{From: "a", To: "b"}, {From: "a", To: "b", FromPort: "story", ToPort: "text"}}, ErrInvalidGraph},
		{"接口连线仍禁止环", []NodeDTO{{ID: "a"}, {ID: "b"}}, []EdgeDTO{{From: "a", To: "b"}, {From: "b", To: "a"}}, ErrInvalidGraph},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if err := validateGraph(tt.nodes, tt.edges); !errors.Is(err, tt.want) {
				t.Fatalf("got %v, want %v", err, tt.want)
			}
		})
	}
}

func TestValidateAllPortSides(t *testing.T) {
	for _, sourceSide := range []string{"left", "right", "top", "bottom"} {
		for _, targetSide := range []string{"left", "right", "top", "bottom"} {
			t.Run(sourceSide+"_"+targetSide, func(t *testing.T) {
				nodes := []NodeDTO{
					{ID: "a", Outputs: []PortDTO{{ID: "out", Name: "结果", Side: sourceSide}}},
					{ID: "b", Inputs: []PortDTO{{ID: "in", Name: "输入", Side: targetSide}}},
				}
				if err := validateGraph(nodes, []EdgeDTO{{From: "a", To: "b", FromPort: "out", ToPort: "in"}}); err != nil {
					t.Fatal(err)
				}
			})
		}
	}
}

func TestPortsPersistAndInputUsesUpstreamOutputOnce(t *testing.T) {
	ctx := testWorkflowContext()
	svc := newTestService(t)
	detail, err := svc.Create(ctx, "接口持久化")
	if err != nil {
		t.Fatal(err)
	}
	nodes := []NodeDTO{
		{ID: "a", Title: "上游", IO: true, Input: "上游唯一结果", Inputs: []PortDTO{}, Outputs: []PortDTO{{ID: "out1", Name: "故事", Side: "left"}, {ID: "out2", Name: "备份", Side: "top"}}},
		{ID: "b", Title: "下游", IO: true, Inputs: []PortDTO{{ID: "in1", Name: "正文", Side: "right"}, {ID: "in2", Name: "参考", Side: "bottom"}}, Outputs: []PortDTO{}},
	}
	edges := []EdgeDTO{{From: "a", FromPort: "out1", To: "b", ToPort: "in1", FromSide: "left", ToSide: "right"}, {From: "a", FromPort: "out2", To: "b", ToPort: "in2"}}
	if err := svc.Save(ctx, detail.Workflow.ID, SaveReq{Name: "接口持久化", Nodes: nodes, Edges: edges}); err != nil {
		t.Fatal(err)
	}
	loaded, err := svc.Get(ctx, detail.Workflow.ID)
	if err != nil {
		t.Fatal(err)
	}
	if loaded.Workflow.Edges[0].FromSide != "left" || loaded.Workflow.Edges[0].ToSide != "right" {
		t.Fatal("画布连线侧边未保存")
	}
	if loaded.Workflow.Nodes[0].Inputs == nil || len(loaded.Workflow.Nodes[0].Inputs) != 0 {
		t.Fatal("明确清空的输入不能恢复为默认接口")
	}
	if loaded.Workflow.Nodes[0].Outputs[1].Name != "备份" || loaded.Workflow.Edges[1].ToPort != "in2" {
		t.Fatal("命名接口或连线端点丢失")
	}
	if loaded.Workflow.Nodes[0].Outputs[1].Side != "top" || loaded.Workflow.Nodes[1].Inputs[1].Side != "bottom" {
		t.Fatal("连接点方向未保存")
	}
	data, err := json.Marshal(loaded.Workflow)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(data), `"inputs":[]`) || !strings.Contains(string(data), `"outputs":[]`) {
		t.Fatal("禁用接口必须序列化为空数组")
	}
	run := runToEnd(t, svc, detail.Workflow.ID)
	if run.Status != "done" {
		t.Fatalf("运行失败: %s", run.Status)
	}
	if got := strings.Count(run.States["b"].Output, "上游唯一结果"); got != 1 {
		t.Fatalf("同一上游结果应该只合并一次, got %d", got)
	}
}
