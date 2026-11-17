package wallet

// FundsActionRejected 只确认资金动作在校验阶段被拒绝。持久化/提交异常、状态或幂等冲突不能据此认定未发生资金动作。
func (m *Module) FundsActionRejected(err error) bool {
	for err != nil {
		if _, joined := err.(interface{ Unwrap() []error }); joined {
			// 多个分支可能包含未知提交结果，不能只挑出其中一条业务错误作无款项依据。
			return false
		}
		switch err {
		case errInsufficient, errAmount, ErrFundsAmount, ErrFundsAuthorization:
			return true
		}
		wrapped, ok := err.(interface{ Unwrap() error })
		if !ok {
			return false
		}
		err = wrapped.Unwrap()
	}
	return false
}
