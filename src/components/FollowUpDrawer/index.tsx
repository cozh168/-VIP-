import { Drawer, Form, Select, Input, DatePicker, Button, Space, Descriptions, Tag, message, Card, Checkbox, Alert, Typography, Steps, Empty } from 'antd';
import dayjs from 'dayjs';
import { useEffect, useMemo, useState } from 'react';
import AiSuggestionPanel from '../AiSuggestionPanel';
import CustomerValueTags from '../CustomerValueTags';
import TemplatePreview from '../TemplatePreview';
import { AiSuggestion, Customer, FollowResult, FollowTask, ScriptTemplate, SmsTemplate } from '../../types';
import { ApiRequestError } from '../../services/apiClient';
import { followTaskService } from '../../services/followTaskService';
import { scriptTemplateService } from '../../services/scriptTemplateService';
import { FollowUpContextData, followUpContextService } from '../../services/followUpContextService';
import { useAuthStore } from '../../store/authStore';
import { formatMoneyByRole, formatStoredCountByRole } from '../../utils/fieldAccess';
import { replaceTemplateVariables } from '../../utils/template';
import { followResultRequiresNextTime, getAllowedFollowResults } from '../../utils/taskStateMachine';
import './FollowUpDrawer.less';

interface FollowUpDrawerProps {
  open: boolean;
  task?: FollowTask | null;
  customer?: Customer | null;
  suggestion?: AiSuggestion | null;
  onClose: () => void;
  onSaved?: () => void;
}

const channelOptions = ['企业微信', '短信', '电话', '到店', 'TicNote听记', '手动记录'].map((value) => ({ label: value, value }));

interface FollowMaterial {
  id: string;
  source: '企微' | 'TicNote';
  time: string;
  title: string;
  content: string;
  communication: string;
  preference: string;
  nextAction: string;
}

function sourceDisplayName(source: FollowMaterial['source']) {
  return source === 'TicNote' ? '电话听记' : '企业微信';
}

function extractPreferenceText(content: string, fallback?: string[]) {
  const values = new Set<string>();
  const favorite = content.match(/偏好([^，；。]+)/)?.[1];
  const needRecord = content.match(/需要记录([^，；。]+)/)?.[1];
  const avoid = content.match(/忌口([^，；。]+)/)?.[1];
  if (favorite) values.add(favorite.trim());
  if (needRecord) values.add(needRecord.trim());
  if (avoid) values.add(`忌口${avoid.trim()}`);
  fallback?.filter(Boolean).slice(0, 3).forEach((item) => values.add(item));
  return values.size ? Array.from(values).join('、') : '暂无明确偏好，按本次沟通继续观察';
}

function normalizeMaterialContent(content: string) {
  return content
    .replace(/^客户回复：/, '')
    .replace(/^企微消息：/, '')
    .replace(/；下次动作：.*$/, '')
    .trim();
}

function normalizeTemplateChannel(channel?: ScriptTemplate['channel']) {
  return channel === '企微卡片' ? '企业微信' : channel;
}

function futureDefaultTime() {
  return dayjs().add(2, 'day').hour(18).minute(0).second(0);
}

export default function FollowUpDrawer({ open, task, customer, suggestion, onClose, onSaved }: FollowUpDrawerProps) {
  const [form] = Form.useForm();
  const currentUser = useAuthStore((state) => state.currentUser);
  const [templates, setTemplates] = useState<ScriptTemplate[]>([]);
  const [smsTemplates, setSmsTemplates] = useState<SmsTemplate[]>([]);
  const [followContext, setFollowContext] = useState<FollowUpContextData | null>(null);
  const [selectedMaterialIds, setSelectedMaterialIds] = useState<string[]>([]);
  const [currentStep, setCurrentStep] = useState(0);
  const selectedTemplateId = Form.useWatch('templateId', form);
  const selectedSmsTemplateId = Form.useWatch('smsTemplateId', form);
  const selectedChannel = Form.useWatch('channel', form);
  const selectedResult = Form.useWatch('result', form) as FollowResult | undefined;
  const selectedTemplate = templates.find((item) => item.id === selectedTemplateId);
  const selectedSmsTemplate = smsTemplates.find((item) => item.id === selectedSmsTemplateId);
  const context = useMemo(() => followContext?.templateContext || {}, [followContext]);
  // 只用传入的实时建议，不再回退任务上冻结的旧副本，确保与作战页口径一致。
  const activeSuggestion = suggestion;
  const membership = customer ? followContext?.memberships.find((item) => item.id === task?.membershipId) || followContext?.memberships.find((item) => item.customerId === customer.id) : undefined;
  const paymentOrder = customer ? followContext?.paymentOrders.find((item) => item.id === task?.paymentOrderId) || followContext?.paymentOrders.find((item) => item.customerId === customer.id && ['pending', 'processing', 'offline_pending_confirm'].includes(item.paymentStatus)) : undefined;
  const latestOrder = followContext?.orders[0];
  const latestTicNote = followContext?.ticNotes.find((item) => item.customerId === customer?.id);
  const sentSmsRecords = (followContext?.smsRecords || []).filter((item) => ['sent', 'delivered'].includes(item.status));
  const allowedResults = useMemo(() => (task ? getAllowedFollowResults(task.status) : []), [task]);
  const needsNextTime = followResultRequiresNextTime(selectedResult);

  const syncMaterials = useMemo<FollowMaterial[]>(() => {
    if (!customer) return [];
    const wecomItems = (followContext?.wecomMessages || [])
      .slice(0, 6)
      .map((item) => ({
        id: `comm-wecom-${item.id}`,
        source: '企微' as const,
        time: item.sentAt,
        title: item.status,
        content: item.replyContent ? `客户回复：${item.replyContent}` : item.content,
        communication: normalizeMaterialContent(item.replyContent || item.content),
        preference: extractPreferenceText(item.replyContent || item.content, customer.preference.favoriteDishes),
        nextAction: item.status === '已读' || item.status === '失败' ? '客户企微回应弱，建议短信或电话补充联系' : '按客户回复继续维护，并设置下次跟进'
      }));
    const ticNoteItems = (followContext?.ticNotes || [])
      .filter((item) => item.customerId === customer.id || !item.customerId)
      .slice(0, 5)
      .map((item) => ({
        id: `comm-ticnote-${item.id}`,
        source: 'TicNote' as const,
        time: item.callTime,
        title: item.sentiment,
        content: `${item.summary}；下次动作：${item.nextAction}`,
        communication: item.summary,
        preference: extractPreferenceText(item.summary, item.keywords),
        nextAction: item.nextAction || '根据通话摘要设置下次跟进'
      }));
    return [...wecomItems, ...ticNoteItems].sort((a, b) => dayjs(b.time).valueOf() - dayjs(a.time).valueOf());
  }, [customer, followContext]);

  useEffect(() => {
    if (!open) return;
    void scriptTemplateService.getTemplates().then(setTemplates);
    void import('../../services/smsService').then(({ smsService }) => smsService.getSmsTemplates().then(setSmsTemplates));
    if (customer) {
      void followUpContextService.getFollowUpContext(customer.id).then((data) => setFollowContext(data));
    } else {
      setFollowContext(null);
    }
    setSelectedMaterialIds([]);
    setCurrentStep(0);
  }, [customer, open]);

  useEffect(() => {
    if (!open || !task) return;
    const template = templates.find((item) => item.id === task.recommendedScriptId);
    const defaultResult = allowedResults.includes('成功跟进') ? '成功跟进' : allowedResults[0];
    form.setFieldsValue({
      channel: activeSuggestion?.recommendedChannel || normalizeTemplateChannel(template?.channel) || '企业微信',
      result: defaultResult,
      templateId: template?.id,
      smsTemplateId: task.smsTemplateId || (activeSuggestion?.recommendedChannel === '短信' ? 'sms-tpl-001' : undefined),
      content: template ? replaceTemplateVariables(template.content, context) : activeSuggestion?.recommendedScript,
      nextFollowTime: defaultResult && followResultRequiresNextTime(defaultResult) ? futureDefaultTime() : undefined,
      smsSendRecordId: undefined
    });
  }, [activeSuggestion, allowedResults, context, form, open, task, templates]);

  useEffect(() => {
    if (!selectedTemplate) return;
    form.setFieldValue('content', replaceTemplateVariables(selectedTemplate.content, context));
  }, [context, form, selectedTemplate]);

  useEffect(() => {
    if (!selectedSmsTemplate || selectedChannel !== '短信') return;
    form.setFieldValue('content', replaceTemplateVariables(selectedSmsTemplate.content, context));
  }, [context, form, selectedChannel, selectedSmsTemplate]);

  useEffect(() => {
    if (selectedChannel !== '短信') form.setFieldValue('smsSendRecordId', undefined);
  }, [form, selectedChannel]);

  useEffect(() => {
    if (needsNextTime && !form.getFieldValue('nextFollowTime')) {
      form.setFieldValue('nextFollowTime', futureDefaultTime());
    }
    if (!needsNextTime && form.getFieldValue('nextFollowTime')) {
      form.setFieldValue('nextFollowTime', undefined);
    }
  }, [form, needsNextTime]);

  const handleSave = async () => {
    if (!task) return;
    try {
      const values = await form.validateFields();
      const shouldSubmitNextTime = followResultRequiresNextTime(values.result);
      const result = await followTaskService.completeTask(task.id, {
        result: values.result,
        channel: values.channel,
        content: values.content,
        nextFollowTime: shouldSubmitNextTime ? values.nextFollowTime?.format('YYYY-MM-DD HH:mm:ss') : undefined,
        ticNoteId: values.ticNoteId,
        smsTemplateId: values.smsTemplateId,
        skipSmsSend: values.channel === '短信' && Boolean(values.smsSendRecordId),
        smsSendRecordId: values.channel === '短信' ? values.smsSendRecordId : undefined,
        sendChannelMessage: false
      });
      if (!result) {
        message.warning('当前任务不能提交：可能已完成、已取消或不在你的处理范围内');
        return;
      }
      message.success('跟进已保存');
      onSaved?.();
      onClose();
    } catch (error) {
      if ((error as { errorFields?: unknown[] })?.errorFields) return;
      if (error instanceof ApiRequestError) {
        message.warning(error.message);
        return;
      }
      message.error(error instanceof Error ? error.message : '跟进保存失败');
    }
  };

  const goNext = async () => {
    if (currentStep === 1) {
      try {
        await form.validateFields(['channel', 'content']);
      } catch {
        return;
      }
    }
    setCurrentStep((step) => Math.min(2, step + 1));
  };

  const generateContentFromMaterials = () => {
    const selected = syncMaterials.filter((item) => selectedMaterialIds.includes(item.id));
    if (!selected.length) {
      message.warning('请选择互动记录');
      return;
    }
    const existing = form.getFieldValue('content') || '';
    if (existing.includes('【客户互动摘要】')) {
      message.warning('已存在互动摘要，请先编辑当前草稿再追加');
      return;
    }
    const block = [
      '【客户互动摘要】',
      ...selected.map((item) => [
        `- ${sourceDisplayName(item.source)} ${dayjs(item.time).format('MM-DD HH:mm')}`,
        `  本次沟通：${item.communication}`,
        `  客户偏好：${item.preference}`,
        `  下次提醒：${item.nextAction}`
      ].join('\n'))
    ].join('\n');
    form.setFieldValue('content', [existing, block].filter(Boolean).join('\n'));
    setCurrentStep(1);
    message.success('已转入沟通内容草稿');
  };

  const depositSelectedMaterials = async () => {
    if (!customer) return;
    const selected = syncMaterials.filter((item) => selectedMaterialIds.includes(item.id));
    if (selected.length !== 1) {
      message.warning(selected.length ? '一次请选择一条互动记录沉淀画像' : '请先选择一条互动记录');
      return;
    }
    const material = selected[0];
    try {
      const result = await followUpContextService.depositFollowMaterial(customer.id, {
        materialId: material.id,
        source: material.source,
        communication: material.communication,
        preference: material.preference,
        nextAction: material.nextAction
      });
      message[result ? 'success' : 'warning'](result ? '已生成客户画像候选，等待审核或复核' : '当前角色不可沉淀该客户互动内容');
    } catch (error) {
      message.warning(error instanceof ApiRequestError ? error.message : '沉淀画像失败');
    }
  };

  const selectedTaskTitle = activeSuggestion?.nextAction || task?.lastInteractionSummary || task?.source || '当前跟进任务';

  return (
    <Drawer
      title={customer ? `写跟进：${customer.name}` : '写跟进'}
      open={open}
      onClose={onClose}
      width={760}
      destroyOnClose
      extra={
        <Space>
          <Button onClick={onClose}>取消</Button>
          {currentStep > 0 && <Button onClick={() => setCurrentStep((step) => Math.max(0, step - 1))}>上一步</Button>}
          {currentStep < 2 ? (
            <Button type="primary" onClick={goNext}>
              下一步
            </Button>
          ) : (
            <Button type="primary" disabled={!allowedResults.length} onClick={handleSave}>
              保存跟进
            </Button>
          )}
        </Space>
      }
    >
      {customer && task ? (
        <Space direction="vertical" size={16} style={{ width: '100%' }}>
          <Card size="small" title="客户摘要">
            <Space wrap size={8}>
              <CustomerValueTags customer={customer} compact />
              <Tag>{formatMoneyByRole(customer.totalSpend, currentUser)}</Tag>
              {membership && <Tag color="orange">{membership.membershipName} / {dayjs(membership.expireAt).format('MM-DD')}到期</Tag>}
              {paymentOrder && <Tag color="purple">支付：{paymentOrder.paymentStatus}</Tag>}
              <Tag>{customer.preference.seatPreference}</Tag>
              <Tag>{latestOrder?.dishes[0]?.name || customer.preference.favoriteDishes[0]}</Tag>
              <Tag color={customer.couponCount ? 'green' : 'default'}>券 {formatStoredCountByRole(customer.couponCount, currentUser, '张')}</Tag>
              {customer.preference.allergies.concat(customer.preference.avoidFood).map((item) => (
                <Tag color="purple" key={item}>忌口：{item}</Tag>
              ))}
            </Space>
            <Typography.Paragraph className="small-text muted" style={{ marginTop: 8, marginBottom: 0 }} ellipsis={{ rows: 2 }}>
              最近听记：{latestTicNote?.summary || '暂无'}；最近消费：{latestOrder?.consumedAt || customer.recentConsumeAt || '-'}
            </Typography.Paragraph>
          </Card>

          <Steps
            size="small"
            current={currentStep}
            items={[
              { title: '任务确认', description: '任务 / 原因 / 证据' },
              { title: '记录沟通', description: '渠道 / 内容' },
              { title: '处理结果', description: '状态 / 下次跟进' }
            ]}
          />

          <Form form={form} layout="vertical">
            {currentStep === 0 && (
              <Space direction="vertical" size={16} style={{ width: '100%' }}>
                <Card size="small" title="任务确认" className="follow-task-confirm-card">
                  <Descriptions size="small" column={2}>
                    <Descriptions.Item label="当前任务">{task.source}</Descriptions.Item>
                    <Descriptions.Item label="任务状态">{task.status}</Descriptions.Item>
                    <Descriptions.Item label="优先级">{task.priority}</Descriptions.Item>
                    <Descriptions.Item label="截止时间">{dayjs(task.dueAt).format('YYYY-MM-DD HH:mm')}</Descriptions.Item>
                    <Descriptions.Item label="推荐渠道">{activeSuggestion?.recommendedChannel || selectedChannel || '企业微信'}</Descriptions.Item>
                    <Descriptions.Item label="最佳时间">{activeSuggestion?.bestContactTime || '10:00-20:00'}</Descriptions.Item>
                  </Descriptions>
                  <Alert
                    showIcon
                    type={task.status === '已逾期' ? 'error' : 'info'}
                    message={selectedTaskTitle}
                    description={activeSuggestion?.riskJudgement || task.lastInteractionSummary || '先确认最近互动和会员权益，再记录本次沟通结果。'}
                    style={{ marginTop: 12 }}
                  />
                  {activeSuggestion?.evidenceItems?.length ? (
                    <div className="follow-evidence-list">
                      {activeSuggestion.evidenceItems.slice(0, 3).map((item) => (
                        <div className="follow-evidence-item" key={item.id}>
                          <Tag>{item.type}</Tag>
                          <span>{item.label}</span>
                          <Typography.Text type="secondary" className="small-text">{item.detail}</Typography.Text>
                        </div>
                      ))}
                    </div>
                  ) : null}
                </Card>
                <AiSuggestionPanel suggestion={activeSuggestion || undefined} />
                {activeSuggestion?.paymentSuggestion && <Alert showIcon type="warning" message="支付建议" description={activeSuggestion.paymentSuggestion} />}
                <Card
                  size="small"
                  title="客户互动摘要"
                  extra={
                    <Space>
                      <Button size="small" onClick={generateContentFromMaterials}>
                        转入沟通内容
                      </Button>
                      <Button size="small" onClick={depositSelectedMaterials}>
                        沉淀画像
                      </Button>
                    </Space>
                  }
                >
                  {syncMaterials.length ? (
                    <Checkbox.Group value={selectedMaterialIds} onChange={(values) => setSelectedMaterialIds(values.map(String))} style={{ width: '100%' }}>
                      <Space direction="vertical" size={8} style={{ width: '100%' }}>
                        {syncMaterials.map((item) => (
                          <div key={item.id} className="follow-material-card">
                            <Checkbox value={item.id} className="follow-material-checkbox">
                              <div className="follow-material-head">
                                <Space wrap>
                                  <Tag color={item.source === '企微' ? 'blue' : 'purple'}>{sourceDisplayName(item.source)}</Tag>
                                  <span className="small-text muted">{dayjs(item.time).format('MM-DD HH:mm')}</span>
                                  <Tag color={item.title === '消极' ? 'red' : item.title === '积极' ? 'green' : undefined}>{item.title}</Tag>
                                </Space>
                              </div>
                              <div className="follow-material-lines">
                                <div>
                                  <span>本次互动</span>
                                  <Typography.Paragraph ellipsis={{ rows: 1 }}>{item.communication}</Typography.Paragraph>
                                </div>
                                <div>
                                  <span>客户偏好</span>
                                  <Typography.Paragraph ellipsis={{ rows: 1 }}>{item.preference}</Typography.Paragraph>
                                </div>
                                <div>
                                  <span>下次提醒</span>
                                  <Typography.Paragraph ellipsis={{ rows: 1 }}>{item.nextAction}</Typography.Paragraph>
                                </div>
                              </div>
                            </Checkbox>
                          </div>
                        ))}
                      </Space>
                    </Checkbox.Group>
                  ) : (
                    <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无互动记录" />
                  )}
                </Card>
              </Space>
            )}

            {currentStep === 1 && (
              <>
                <Form.Item label="推荐话术模板" name="templateId">
                  <Select
                    showSearch
                    allowClear
                    optionFilterProp="label"
                    options={templates.map((item) => ({ label: `${item.name} / ${item.channel}`, value: item.id }))}
                  />
                </Form.Item>
                {selectedTemplate && <TemplatePreview template={selectedTemplate.content} context={context} />}
                <Form.Item label="实际沟通渠道" name="channel" rules={[{ required: true, message: '请选择沟通渠道' }]}>
                  <Select options={channelOptions} />
                </Form.Item>
                {selectedChannel === '企业微信' && (
                  <Alert
                    showIcon
                    type="info"
                    message="写跟进只记录已发生沟通"
                    description="如需系统发送企微，请回到客户详情页点击“发送企微”并确认预览。"
                    style={{ marginBottom: 16 }}
                  />
                )}
                {selectedChannel === '短信' && (
                  <Card size="small" title="短信内容记录">
                    <Space direction="vertical" style={{ width: '100%' }}>
                      <Alert
                        showIcon
                        type="info"
                        message="写跟进不会自动发送短信"
                        description="如果短信已经通过短信中心或任务卡发送，可在处理结果中关联已发送证据。"
                      />
                      <Form.Item label="短信模板" name="smsTemplateId">
                        <Select
                          showSearch
                          allowClear
                          optionFilterProp="label"
                          options={smsTemplates
                            .filter((item) => item.enabled && item.auditStatus === '审核通过')
                            .map((item) => ({ label: `${item.templateName} / ${item.scene}`, value: item.id }))}
                        />
                      </Form.Item>
                      {selectedSmsTemplate && <TemplatePreview template={selectedSmsTemplate.content} context={context} />}
                    </Space>
                  </Card>
                )}
                <Form.Item label="本次沟通内容" name="content" rules={[{ required: true, message: '请输入跟进内容' }]}>
                  <Input.TextArea rows={6} placeholder="记录实际说了什么、客户怎么反馈、有没有明确承诺或异议。" />
                </Form.Item>
              </>
            )}

            {currentStep === 2 && (
              <>
                <Alert
                  showIcon
                  type="info"
                  message="保存后只更新任务状态和客户时间线"
                  description="不会自动发送企微、短信，也不会生成支付链接；需再跟进和无回应会创建后续提醒。"
                  style={{ marginBottom: 16 }}
                />
                <Form.Item label="跟进结果" name="result" rules={[{ required: true, message: '请选择跟进结果' }]}>
                  <Select
                    options={allowedResults.map((value) => ({ label: value, value }))}
                    placeholder={allowedResults.length ? '选择本次处理结果' : '当前任务状态不可继续处理'}
                  />
                </Form.Item>
                {needsNextTime && (
                  <Form.Item
                    label="下次跟进时间"
                    name="nextFollowTime"
                    rules={[
                      { required: true, message: '请选择下次跟进时间' },
                      {
                        validator: (_, value) => {
                          if (!value || value.isAfter(dayjs())) return Promise.resolve();
                          return Promise.reject(new Error('下次跟进时间必须晚于当前时间'));
                        }
                      }
                    ]}
                  >
                    <DatePicker showTime style={{ width: '100%' }} />
                  </Form.Item>
                )}
                {selectedChannel === '短信' && (
                  <Form.Item label="关联已发送短信证据" name="smsSendRecordId">
                    <Select
                      allowClear
                      placeholder={sentSmsRecords.length ? '选择已发送短信记录' : '暂无可关联的成功短信'}
                      options={sentSmsRecords.map((item) => ({
                        label: `${dayjs(item.sentAt || item.createdAt).format('MM-DD HH:mm')} / ${item.status} / ${item.content.slice(0, 28)}`,
                        value: item.id
                      }))}
                    />
                  </Form.Item>
                )}
                <Form.Item label="关联TicNote听记" name="ticNoteId">
                  <Select
                    allowClear
                    options={(followContext?.ticNotes || []).map((item) => ({ label: `${item.recordId} / ${item.summary}`, value: item.id }))}
                  />
                </Form.Item>
                <Form.Item label="最终跟进内容" name="content" rules={[{ required: true, message: '请输入跟进内容' }]}>
                  <Input.TextArea rows={5} />
                </Form.Item>
              </>
            )}
          </Form>
        </Space>
      ) : (
        <Empty description="请选择一个具体任务后再写跟进" />
      )}
    </Drawer>
  );
}
