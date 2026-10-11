package app

import "context"

// 定义路径不读取历史正文；旧测试仓库仍可只实现基础 Repository。
type definitionRepository interface {
	LoadDefinition(context.Context, string) (workflowFile, error)
	StoreDefinition(context.Context, workflowFile) error
	Summaries(context.Context) ([]WorkflowListItem, error)
	LoadRun(context.Context, string, string) (RunDTO, error)
}

func (s *service) loadDefinition(ctx context.Context, id string) (workflowFile, error) {
	if repo, ok := s.repo.(definitionRepository); ok {
		return repo.LoadDefinition(ctx, id)
	}
	return s.repo.Load(ctx, id)
}

func (s *service) storeDefinition(ctx context.Context, f workflowFile) error {
	if repo, ok := s.repo.(definitionRepository); ok {
		return repo.StoreDefinition(ctx, f)
	}
	return s.repo.Store(ctx, f)
}

func (s *service) loadLatest(ctx context.Context, id string) (workflowFile, error) {
	f, err := s.loadDefinition(ctx, id)
	if err != nil {
		return f, err
	}
	if f.LastRun == nil && f.LastRunID != "" {
		if repo, ok := s.repo.(definitionRepository); ok {
			r, err := repo.LoadRun(ctx, id, f.LastRunID)
			if err != nil {
				return f, err
			}
			f.LastRun = &r
		}
	}
	return f, nil
}
