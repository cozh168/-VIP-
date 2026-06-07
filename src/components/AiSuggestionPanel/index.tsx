import { Card, Collapse, Descriptions, Empty, Progress, Space, Tag, Typography } from 'antd';
import { AiSuggestion } from '../../types';
import './AiSuggestionPanel.less';

interface AiSuggestionPanelProps {
  suggestion?: AiSuggestion;
  title?: string;
  compact?: boolean;
}

const rhythmColor: Record<AiSuggestion['rhythmStatus'], string> = {
  正常: 'green',
  偏慢: 'orange',
  偏快: 'blue',
  停滞: 'red'
};

export default function AiSuggestionPanel({ suggestion, title = 'AI销售建议', compact = false }: AiSuggestionPanelProps) {
  if (!suggestion) {
    return (
      <Card size="small" title={title} className={`ai-panel ${compact ? 'ai-panel-compact' : ''}`}>
        <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无AI建议" />
      </Card>
    );
  }

  return (
    <Card size="small" title={title} className={`ai-panel ${compact ? 'ai-panel-compact' : ''}`}>
      <Space direction="vertical" size={12} style={{ width: '100%' }}>
        <div className="ai-trust-bar">
          <div>
            <span>可信度</span>
            <strong>{suggestion.confidence}%</strong>
          </div>
          <Progress
            percent={suggestion.confidence}
            showInfo={false}
            strokeColor={suggestion.confidence >= 85 ? '#12b76a' : suggestion.confidence >= 76 ? '#f79009' : '#d92d20'}
          />
          <Tag color={suggestion.reviewRequired ? 'orange' : 'green'}>{suggestion.reviewRequired ? '建议复核' : '可直接执行'}</Tag>
          <Typography.Text type="secondary" className="small-text">
            {suggestion.modelVersion} / {suggestion.evidenceTimeRange}
          </Typography.Text>
        </div>

        <div className={`ai-next-action ${suggestion.managerIntervention ? 'warning' : ''}`}>
          <span>{suggestion.managerIntervention ? '需店长介入' : '下一步动作'}</span>
          <strong>{suggestion.nextAction}</strong>
          <p>{suggestion.decisionReason}</p>
        </div>

        <Collapse
          className="ai-panel-sections"
          size="small"
          items={[
            {
              key: 'strategy',
              label: (
                <span className="ai-collapse-label">
                  <strong>渠道、时机和主题</strong>
                  <em>{suggestion.recommendedChannel} · {suggestion.bestContactTime}</em>
                </span>
              ),
              children: (
                <div className="ai-action-board">
                  <div className="ai-action-cell primary">
                    <span>推荐渠道</span>
                    <strong>{suggestion.recommendedChannel}</strong>
                    <em>{suggestion.channelReason}</em>
                  </div>
                  <div className="ai-action-cell">
                    <span>最佳时机</span>
                    <strong>{suggestion.bestContactTime}</strong>
                    <em>{suggestion.conversionGoal}</em>
                  </div>
                  <div className="ai-action-cell">
                    <span>沟通主题</span>
                    <strong>{suggestion.communicationTopic}</strong>
                    <em>{suggestion.lastConcern}</em>
                  </div>
                  <div className="ai-action-cell">
                    <span>节奏判断</span>
                    <strong><Tag color={rhythmColor[suggestion.rhythmStatus]}>{suggestion.rhythmStatus}</Tag></strong>
                    <em>{suggestion.riskJudgement}</em>
                  </div>
                </div>
              )
            },
            {
              key: 'execution',
              label: (
                <span className="ai-collapse-label">
                  <strong>执行步骤和注意事项</strong>
                  <em>{suggestion.actionChecklist.length} 步 · {suggestion.attentionPoints.length} 个注意点</em>
                </span>
              ),
              children: (
                <div className="ai-check-grid">
                  <div>
                    <Typography.Text strong>执行步骤</Typography.Text>
                    <ol>
                      {suggestion.actionChecklist.map((item) => <li key={item}>{item}</li>)}
                    </ol>
                  </div>
                  <div>
                    <Typography.Text strong>注意事项</Typography.Text>
                    <Space wrap size={[6, 6]} className="ai-tag-list">
                      {suggestion.attentionPoints.map((item) => <Tag color="red" key={item}>{item}</Tag>)}
                      {suggestion.managerIntervention && <Tag color="purple">店长介入</Tag>}
                      {!suggestion.smsAllowed && <Tag color="red">不可发短信</Tag>}
                    </Space>
                  </div>
                </div>
              )
            },
            {
              key: 'resources',
              label: (
                <span className="ai-collapse-label">
                  <strong>推荐资源</strong>
                  <em>{suggestion.recommendedDishes.slice(0, 2).join('、') || '暂无菜品'} · {suggestion.recommendedBenefits.length} 个权益</em>
                </span>
              ),
              children: (
                <div className="ai-resource-strip">
                  <span>推荐菜品</span>
                  {suggestion.recommendedDishes.slice(0, 3).map((item) => <Tag key={item}>{item}</Tag>)}
                  <span>推荐权益</span>
                  {suggestion.recommendedBenefits.slice(0, 2).map((item) => <Tag color="green" key={item}>{item}</Tag>)}
                </div>
              )
            },
            {
              key: 'detail',
              label: (
                <span className="ai-collapse-label">
                  <strong>依据、话术、禁忌和证据</strong>
                  <em>{suggestion.evidenceItems.length} 条证据 · {suggestion.knowledgeReferences.length} 条知识引用</em>
                </span>
              ),
              children: (
                <Space direction="vertical" size={12} style={{ width: '100%' }}>
                  <Descriptions size="small" column={1} bordered>
                    <Descriptions.Item label="判断依据">
                      {suggestion.decisionReason}
                    </Descriptions.Item>
                    <Descriptions.Item label="推荐话术">{suggestion.recommendedScript}</Descriptions.Item>
                    <Descriptions.Item label="应避开表达">
                      <Space wrap>{suggestion.avoidExpressions.map((item) => <Tag color="red" key={item}>{item}</Tag>)}</Space>
                    </Descriptions.Item>
                    <Descriptions.Item label="上次关注点">{suggestion.lastConcern}</Descriptions.Item>
                    {suggestion.reviewRequired && <Descriptions.Item label="人工复核">{suggestion.reviewReason}</Descriptions.Item>}
                    {suggestion.renewalSuggestion && <Descriptions.Item label="续费建议">{suggestion.renewalSuggestion}</Descriptions.Item>}
                    {suggestion.paymentSuggestion && <Descriptions.Item label="支付建议">{suggestion.paymentSuggestion}</Descriptions.Item>}
                    {suggestion.smsSuggestion && <Descriptions.Item label="短信建议">{suggestion.smsSuggestion}</Descriptions.Item>}
                    {suggestion.ticNoteReminder && <Descriptions.Item label="TicNote提醒">{suggestion.ticNoteReminder}</Descriptions.Item>}
                  </Descriptions>
                  <div className="ai-evidence-list">
                    <Typography.Text strong>引用证据</Typography.Text>
                    {suggestion.evidenceItems.slice(0, 6).map((item) => (
                      <div key={`${item.type}-${item.id}`} className="ai-evidence-item">
                        <Tag>{item.type}</Tag>
                        <div>
                          <strong>{item.label}</strong>
                          <p>{item.detail}</p>
                        </div>
                        <span>{item.confidence}%</span>
                      </div>
                    ))}
                  </div>
                  {suggestion.knowledgeReferences.length > 0 && (
                    <div className="ai-knowledge-list">
                      <Typography.Text strong>知识库引用</Typography.Text>
                      {suggestion.knowledgeReferences.slice(0, 4).map((item) => (
                        <div key={item.id}>
                          <Tag color="purple">{item.category}</Tag>
                          <span>{item.title}</span>
                          <small>{item.reason} / v{item.version}</small>
                        </div>
                      ))}
                    </div>
                  )}
                  {!compact && suggestion.citedKnowledgeIds.length > 0 && (
                    <Typography.Text type="secondary" className="small-text">
                      引用知识：{suggestion.citedKnowledgeIds.join('、')}
                    </Typography.Text>
                  )}
                </Space>
              )
            }
          ]}
        />
      </Space>
    </Card>
  );
}
