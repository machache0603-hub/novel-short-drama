import { useStarDome } from '../logic/useStarDome'
import styles from '../styles/star-dome.module.css'

export default function StarDome() {
  const { setCanvasEl } = useStarDome()
  return <canvas className={styles.sky} ref={setCanvasEl} aria-hidden="true" />
}
