import { agentTextParts } from '../logic/text'
interface Props { text: string }
export default function AgentText({ text }: Props) { return <div>{agentTextParts(text).map((part, index) => part.href ? <a key={index} href={part.href} target="_blank" rel="noreferrer">{part.text}</a> : <span key={index}>{part.text}</span>)}</div> }
