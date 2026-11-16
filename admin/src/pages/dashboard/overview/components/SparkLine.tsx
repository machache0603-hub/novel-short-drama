import type { TrendPoint } from '../../../../api/admin'
import { SPARK_H, SPARK_W } from '../logic/chart'
import { useSparkLine } from '../logic/useSparkLine'
import styles from '../styles/sparkLine.module.css'

interface Props {
  points: TrendPoint[]
}

// 火花线:每日新增合计,末段与端点主色强调。
export default function SparkLine({ points }: Props) {
  const spark = useSparkLine(points)
  if (!spark) return null
  return (
    <svg
      width={SPARK_W}
      height={SPARK_H}
      viewBox={`0 0 ${SPARK_W} ${SPARK_H}`}
      className={styles.spark}
      role="img"
      aria-label="近14日每日新增火花线"
    >
      <path className={styles.line} d={spark.line} />
      <path className={styles.last} d={spark.last} />
      <circle className={styles.dot} cx={spark.dot.x} cy={spark.dot.y} r={3.4} />
    </svg>
  )
}
