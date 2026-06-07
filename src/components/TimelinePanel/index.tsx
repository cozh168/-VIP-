import { Timeline, Typography } from 'antd';
import { InteractionRecord } from '../../types';
import { formatDateTime } from '../../utils/date';

export default function TimelinePanel({ records }: { records: InteractionRecord[] }) {
  return (
    <Timeline
      items={records.map((record) => ({
        color: record.result === '无回应' ? 'gray' : record.result === '需要店长处理' ? 'red' : 'blue',
        children: (
          <div>
            <Typography.Text strong>
              {record.channel} / {record.type}
            </Typography.Text>
            <div className="muted small-text">{formatDateTime(record.createdAt)}</div>
            <div>{record.summary}</div>
            <Typography.Paragraph className="small-text" type="secondary" ellipsis={{ rows: 2, expandable: true }}>
              {record.content}
            </Typography.Paragraph>
          </div>
        )
      }))}
    />
  );
}
