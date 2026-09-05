import PresetsPage from '..'

// 角色卡从锦囊页签提升为独立导航页面，底层仍复用同一套 preset 业务能力与数据。
export default function CharactersPage() {
  return <PresetsPage section="characters" />
}
