import DataTable from '../../../../components/DataTable'
import type { BillingLine } from '../../../../types/billing'
import { microsText } from '../../../../utils/billing'
import { receiptLineName, receiptLineRate, usageQuantity } from '../logic/report'
import styles from '../styles/usageRecords.module.css'

interface Props { lines: BillingLine[] }

export default function UsageBillingLines({ lines }: Props) {
  return <div className={styles.billingLines}>
    <DataTable label="计费分项">
      <table>
        <thead><tr><th scope="col">计量项</th><th scope="col" data-align="end">实际用量</th><th scope="col" data-align="end">计费用量</th><th scope="col" data-align="end">当时单价</th><th scope="col" data-align="end">金额</th></tr></thead>
        <tbody>{lines.map(line => <tr key={line.itemId}>
          <td>{receiptLineName(line)}</td>
          <td data-align="end">{usageQuantity(line.actualQuantity)}</td>
          <td data-align="end">{usageQuantity(line.billableQuantity)}</td>
          <td data-align="end">{receiptLineRate(line)}</td>
          <td data-align="end">{microsText(line.amountMicros)}</td>
        </tr>)}</tbody>
      </table>
    </DataTable>
  </div>
}
