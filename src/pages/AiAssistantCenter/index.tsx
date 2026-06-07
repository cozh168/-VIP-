import { RobotOutlined, SendOutlined } from '@ant-design/icons';
import { Button, Card, Empty, Input, List, Popover, Skeleton, Space, Tag, Typography } from 'antd';
import dayjs from 'dayjs';
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import MetricCard from '../../components/MetricCard';
import { aiAssistantService } from '../../services/aiAssistantService';
import { useAuthStore } from '../../store/authStore';
import { AiAssistantMessage } from '../../types';
import './AiAssistantCenter.less';

type AssistantOverview = Awaited<ReturnType<typeof aiAssistantService.getOverview>>;

const severityColor: Record<string, string> = {
  高: 'red',
  中: 'orange',
  低: 'green'
};

export default function AiAssistantCenter() {
  const navigate = useNavigate();
  const currentUser = useAuthStore((state) => state.currentUser);
  const [overview, setOverview] = useState<AssistantOverview | null>(null);
  const [messages, setMessages] = useState<AiAssistantMessage[]>([]);
  const [question, setQuestion] = useState('');
  const [loading, setLoading] = useState(false);
  const [overviewLoading, setOverviewLoading] = useState(true);

  const load = async () => {
    setOverviewLoading(true);
    setOverview(null);
    const data = await aiAssistantService.getOverview(currentUser);
    setOverview(data);
    setOverviewLoading(false);
  };

  useEffect(() => {
    void load();
  }, [currentUser]);

  const sendQuestion = async (text?: string) => {
    const value = (text || question).trim();
    if (!value) return;
    const userMessage: AiAssistantMessage = {
      id: `assistant-page-user-${Date.now()}`,
      role: 'user',
      content: value,
      createdAt: dayjs().format('YYYY-MM-DD HH:mm:ss')
    };
    setMessages((list) => [...list, userMessage]);
    setQuestion('');
    setLoading(true);
    try {
      const answer = await aiAssistantService.ask(value, currentUser);
      setMessages((list) => [
        ...list,
        {
          id: `assistant-page-answer-${Date.now()}`,
          role: 'assistant',
          content: answer.content,
          answer,
          createdAt: dayjs().format('YYYY-MM-DD HH:mm:ss')
        }
      ]);
    } finally {
      setLoading(false);
    }
  };

  const metrics = overview?.metrics;

  return (
    <div className="page assistant-page">
      <div className="page-header">
        <div>
          <h1 className="page-title">AI助手</h1>
          <div className="page-subtitle">按当前角色权限回答系统数据问题，并给出可跳转的处理动作。</div>
        </div>
        <Space>
          <Tag color="blue">数据范围：{overview?.scopeText || '-'}</Tag>
          <Popover
            placement="bottomRight"
            title="回答口径"
            content={
              <div className="assistant-scope-popover">
                <span>只查询当前角色权限范围内的数据。</span>
                <span>回答会展示来源，并提供可跳转的处理动作。</span>
              </div>
            }
            trigger="click"
          >
            <Button size="small" type="text">口径</Button>
          </Popover>
          <Button onClick={load}>刷新洞察</Button>
        </Space>
      </div>

      {overviewLoading ? (
        <Card>
          <Skeleton active paragraph={{ rows: 8 }} />
        </Card>
      ) : (
        <div className="assistant-metric-grid">
          <MetricCard title="今日未完成" value={metrics?.todayTodo || 0} trend="down" />
          <MetricCard title="逾期任务" value={metrics?.overdue || 0} trend="down" />
          <MetricCard title="风险客户" value={metrics?.riskCustomers || 0} trend="down" />
          <MetricCard title="会员到期" value={metrics?.expiringMemberships || 0} trend="down" />
          <MetricCard title="支付失败" value={metrics?.failedPayments || 0} trend="down" />
          <MetricCard title="AI教练预警" value={metrics?.lowReviews || 0} trend="down" />
        </div>
      )}

      {!overviewLoading && <div className="assistant-layout">
        <Space direction="vertical" size={14} style={{ width: '100%' }}>
          <Card title="今日异常洞察" extra={<Tag color="red">自动汇总</Tag>}>
            <div className="assistant-insight-grid">
              {overview?.insights.map((item) => (
                <div className="assistant-insight-card" key={item.title}>
                  <div className="assistant-insight-head">
                    <Typography.Text strong>{item.title}</Typography.Text>
                    <Tag color={severityColor[item.severity]}>{item.severity}</Tag>
                  </div>
                  <Typography.Paragraph>{item.content}</Typography.Paragraph>
                  <Button size="small" onClick={() => navigate(item.route)}>处理</Button>
                </div>
              ))}
            </div>
          </Card>

          <Card title="快捷问题">
            <div className="assistant-question-grid">
              {overview?.recommendedQuestions.map((item) => (
                <Button key={item} onClick={() => sendQuestion(item)}>
                  {item}
                </Button>
              ))}
            </div>
          </Card>

        </Space>

        <Card
          title={<Space><RobotOutlined />对话问答</Space>}
          extra={<Tag color="blue">{currentUser?.roleName || '-'}</Tag>}
          className="assistant-chat-card"
        >
          <div className="assistant-page-thread">
            {messages.length ? messages.map((message) => (
              <div className={`assistant-page-message ${message.role}`} key={message.id}>
                <div className="assistant-page-message-head">
                  <Typography.Text strong>{message.role === 'user' ? '你' : 'AI助手'}</Typography.Text>
                  <span>{dayjs(message.createdAt).format('HH:mm')}</span>
                </div>
                <Typography.Paragraph>{message.content}</Typography.Paragraph>
                {message.answer && (
                  <div className="assistant-page-answer">
                    <Typography.Text strong>{message.answer.title}</Typography.Text>
                    <div className="assistant-page-tags">
                      {message.answer.highlights.map((item) => <Tag key={item}>{item}</Tag>)}
                    </div>
                    <div className="assistant-page-sources">
                      <Typography.Text type="secondary" className="small-text">数据来源</Typography.Text>
                      {message.answer.sources.map((source) => (
                        <div key={source.label}>
                          <strong>{source.label}</strong>
                          <span>{source.detail}</span>
                        </div>
                      ))}
                    </div>
                    <Space wrap>
                      {message.answer.actions.map((action) => (
                        <Button key={action.route} size="small" type="primary" onClick={() => navigate(action.route)}>
                          {action.label}
                        </Button>
                      ))}
                    </Space>
                  </div>
                )}
              </div>
            )) : (
              <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="选择快捷问题，或直接输入你要查询的系统数据。" />
            )}
          </div>

          <div className="assistant-page-input">
            <Input.TextArea
              rows={3}
              value={question}
              placeholder="例如：本月销售KPI还差多少？"
              onChange={(event) => setQuestion(event.target.value)}
              onPressEnter={(event) => {
                if (!event.shiftKey) {
                  event.preventDefault();
                  void sendQuestion();
                }
              }}
            />
            <Button type="primary" icon={<SendOutlined />} loading={loading} onClick={() => sendQuestion()}>
              发送
            </Button>
          </div>
        </Card>
      </div>}
    </div>
  );
}
