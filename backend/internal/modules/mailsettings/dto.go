package mailsettings

type DTO struct {
	Enabled     bool   `json:"enabled"`
	Host        string `json:"host"`
	Port        string `json:"port"`
	User        string `json:"user"`
	FromName    string `json:"fromName"`
	HasPassword bool   `json:"hasPassword"`
}
type Update struct {
	Enabled  *bool  `json:"enabled"`
	Host     string `json:"host"`
	Port     string `json:"port"`
	User     string `json:"user"`
	FromName string `json:"fromName"`
	Password string `json:"password"`
}
