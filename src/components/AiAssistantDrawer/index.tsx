import { RobotOutlined, SendOutlined } from '@ant-design/icons';
import { Button, Drawer, Empty, Input, Popover, Space, Tag, Typography } from 'antd';
import dayjs from 'dayjs';
import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { aiAssistantService } from '../../services/aiAssistantService';
import { useAuthStore } from '../../store/authStore';
import { AiAssistantMessage } from '../../types';
import './AiAssistantDrawer.less';

interface AiAssistantDrawerProps {
  open: boolean;
  onClose: () => void;
}

const basePrompts = [
  '今天哪些销售没有完成跟进？',
  '今天店里的情况怎么样？',
  '哪些会员即将到期还没续费？',
  '哪些客户企微无回应？',
  '哪些销售需要AI教练辅导？',
  '本月销售KPI还差多少？'
];

const financePrompts = ['今天有哪些线下待确认订单？', '今天有哪些支付失败订单？', '本月续费金额差距是多少？'];
const frontDeskPrompts = ['今天有哪些高风险客户到店要注意？', '本店客户接待需要注意什么？'];

export default function AiAssistantDrawer({ open, onClose }: AiAssistantDrawerProps) {
  const navigate = useNavigate();
  const currentUser = useAuthStore((state) => state.currentUser);
  const [question, setQuestion] = useState('');
  const [loading, setLoading] = useState(false);
  const [messages, setMessages] = useState<AiAssistantMessage[]>([]);

  const prompts = useMemo(() => {
    if (currentUser?.role === 'finance') return financePrompts;
    if (currentUser?.role === 'frontdesk') return frontDeskPrompts;
    return basePrompts;
  }, [currentUser?.role]);

  const sendQuestion = async (text?: string) => {
    const value = (text || question).trim();
    if (!value) return;
    const userMessage: AiAssistantMessage = {
      id: `assistant-user-${Date.now()}`,
      role: 'user',
      content: value,
      createdAt: dayjs().format('YYYY-MM-DD HH:mm:ss')
    };
    setMessages((list) => [...list, userMessage]);
    setQuestion('');
    setLoading(true);
    try {
      const answer = await aiAssistantService.ask(value, currentUser);
      const assistantMessage: AiAssistantMessage = {
        id: `assistant-answer-${Date.now()}`,
        role: 'assistant',
        content: answer.content,
        answer,
        createdAt: dayjs().format('YYYY-MM-DD HH:mm:ss')
      };
      setMessages((list) => [...list, assistantMessage]);
    } finally {
      setLoading(false);
    }
  };

  return (
    <Drawer
      title={<Space><RobotOutlined />AI助手</Space>}
      width={520}
      open={open}
      onClose={onClose}
      className="ai-assistant-drawer"
      extra={
        <Space size={8}>
          <Popover
            placement="bottomRight"
            title="回答口径"
            content={
              <div className="assistant-scope-popover">
                <span>只查询当前角色有权限看到的客户、任务、会员、支付、互动、KPI和AI销售教练数据。</span>
                <span>系统没有的数据不会编造，回答会标明来源。</span>
              </div>
            }
            trigger="click"
          >
            <Button size="small" type="text">数据范围</Button>
          </Popover>
          <Tag color="blue">{currentUser?.roleName || '未登录'}</Tag>
        </Space>
      }
    >
      <Space direction="vertical" size={12} style={{ width: '100%' }}>
        <div className="assistant-prompts">
          {prompts.map((item) => (
            <Button key={item} size="small" onClick={() => sendQuestion(item)}>
              {item}
            </Button>
          ))}
        </div>

        <div className="assistant-thread">
          {messages.length ? messages.map((message) => (
            <div className={`assistant-message ${message.role}`} key={message.id}>
              <div className="assistant-message-head">
                <Typography.Text strong>{message.role === 'user' ? '你' : 'AI助手'}</Typography.Text>
                <span>{dayjs(message.createdAt).format('HH:mm')}</span>
              </div>
              <Typography.Paragraph>{message.content}</Typography.Paragraph>
              {message.answer && (
                <div className="assistant-answer">
                  <Typography.Text strong>{message.answer.title}</Typography.Text>
                  {message.answer.highlights.length > 0 && (
                    <div className="assistant-highlight-list">
                      {message.answer.highlights.map((item) => <Tag key={item}>{item}</Tag>)}
                    </div>
                  )}
                  {message.answer.sources.length > 0 && (
                    <div className="assistant-source-list">
                      <Typography.Text type="secondary" className="small-text">数据来源</Typography.Text>
                      {message.answer.sources.map((source) => (
                        <div key={source.label}>
                          <strong>{source.label}</strong>
                          <span>{source.detail}</span>
                        </div>
                      ))}
                    </div>
                  )}
                  {message.answer.actions.length > 0 && (
                    <Space wrap>
                      {message.answer.actions.map((action) => (
                        <Button
                          key={action.route}
                          size="small"
                          type="primary"
                          onClick={() => {
                            navigate(action.route);
                            onClose();
                          }}
                        >
                          {action.label}
                        </Button>
                      ))}
                    </Space>
                  )}
                </div>
              )}
            </div>
          )) : (
            <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="输入问题查看今日跟进、门店情况、会员到期、支付失败、AI教练预警或KPI差距。" />
          )}
        </div>

        <div className="assistant-input-row">
          <Input.TextArea
            value={question}
            rows={2}
            placeholder="例如：今天哪些销售没有完成跟进？"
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
      </Space>
    </Drawer>
  );
}
