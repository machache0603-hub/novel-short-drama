package publicresponse

import (
	"backend/internal/modules/workflow/domain"
	"backend/internal/pkg/meter"
	"backend/internal/pkg/rating"
	"encoding/json"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestPublicBillingHidesProcurementAndAcceptedCredentialsWithoutMutatingAudit(t *testing.T) {
	cost := int64(12345)
	usage := &meter.Usage{TaskID: "private-task", CostCurrency: "CNY", Billing: &rating.Settlement{Payer: "site", OperationID: "op", InvocationID: "inv", AttemptID: "inv:provider-secret", Cost: &rating.Cost{Status: "actual", ActualMicros: &cost, Channel: "provider-secret"}, Facts: []rating.Fact{{AttemptID: "inv:provider-secret", ReceiptID: "private-task"}}}}
	node := domain.NodeDTO{ID: "n", ImageGeneration: &domain.ImageGenerationDTO{Usage: usage}, ResultHistory: []domain.NodeResultDTO{{State: domain.NodeRunDTO{Usage: usage}}}}
	run := domain.RunDTO{ID: "run", States: map[string]domain.NodeRunDTO{"n": {Usage: usage}}, AcceptedBilling: map[string]map[string]rating.Version{"n": {"provider-secret": {ID: "price-version"}}}, FrozenExecution: map[string]json.RawMessage{"n": json.RawMessage(`{"Key":"credential-secret","Base":"https://private.example"}`)}}
	for _, value := range []any{node, run, []domain.RunDTO{run}, domain.WorkflowDetail{Workflow: domain.WorkflowDTO{Nodes: []domain.NodeDTO{node}}, LastRun: &run}, domain.NodeImageResultDTO{ImageGeneration: node.ImageGeneration}} {
		before, _ := json.Marshal(value)
		response := httptest.NewRecorder()
		OK(response, value)
		for _, secret := range []string{"provider-secret", "credential-secret", "private.example", "private-task", "12345"} {
			if strings.Contains(response.Body.String(), secret) {
				t.Fatalf("private billing in %T: %s", value, response.Body.String())
			}
		}
		after, _ := json.Marshal(value)
		if string(before) != string(after) {
			t.Fatal("public projection modified audit state")
		}
	}
	if usage.Billing.Cost == nil || usage.Billing.AttemptID == "" || run.FrozenExecution["n"] == nil {
		t.Fatal("audit evidence lost")
	}
}
