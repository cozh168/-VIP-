import { DownloadOutlined, PlusOutlined, UserSwitchOutlined } from '@ant-design/icons';
import { Alert, Button, Card, DatePicker, Form, Input, Modal, Select, Space, Switch, Table, Tag, message } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import dayjs from 'dayjs';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { isBackendApiEnabled } from '../../services/apiClient';
import { useNavigate } from 'react-router-dom';
import CustomerValueTags from '../../components/CustomerValueTags';
import StatusBadge from '../../components/StatusBadge';
import { ApiRequestError } from '../../services/apiClient';
import { createOperationAudit } from '../../services/auditService';
import { customerService } from '../../services/customerService';
import { dataGovernanceService } from '../../services/dataGovernanceService';
import { storeService } from '../../services/storeService';
import { userService } from '../../services/userService';
import { vipService } from '../../services/vipService';
import { workbenchContextService } from '../../services/workbenchContextService';
import { useAuthStore } from '../../store/authStore';
import { Customer, InteractionRecord, Store, User, VipLevel } from '../../types';
import { formatDate } from '../../utils/date';
import { canExportData, formatMoneyByRole, formatPhoneByRole } from '../../utils/fieldAccess';
import { calculateSpendingVipLevel, getCustomerValueSummary, getVipLevelDisplayName } from '../../utils/vip';

const vipLevels: VipLevel[] = ['VIP-2W', 'VIP-3W', 'VIP-5W', 'VIP-10W', '企业VIP', '老板重点客户', '待确认VIP'];

type CreateCustomerFormValues = {
  name: string;
  phone: string;
  storeId: string;
  salesId?: string;
  memberId?: string;
  source?: string;
  isEnterprise?: boolean;
  companyName?: string;
  tags?: string;
  birthday?: string | dayjs.Dayjs;
  importantRemark?: string;
};

const phoneRule = /^1[3-9]\d{9}$/;

function normalizeBirthday(value?: string | dayjs.Dayjs) {
  if (!value) return undefined;
  if (dayjs.isDayjs(value)) return value.format('YYYY-MM-DD');
  const text = String(value).trim();
  return text || undefined;
}

function matchesValueFilter(customer: Customer, level?: VipLevel) {
  if (!level) return true;
  if (customer.vipLevel === level) return true;
  if (calculateSpendingVipLevel(customer) === level) return true;
  if (level === '企业VIP') return customer.isEnterprise || customer.tags.includes('企业客户');
  if (level === '老板重点客户') return customer.manualVipLevel === '老板重点客户' || customer.tags.includes('老板重点客户');
  if (level === '待确认VIP') return customer.manualVipLevel === '待确认VIP' || customer.tags.includes('CRM重点客户');
  return false;
}

export default function VipCustomerPool() {
  const navigate = useNavigate();
  const currentUser = useAuthStore((state) => state.currentUser);
  const [createForm] = Form.useForm<CreateCustomerFormValues>();
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [allCustomers, setAllCustomers] = useState<Customer[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [loading, setLoading] = useState(false);
  const [stores, setStores] = useState<Store[]>([]);
  const [users, setUsers] = useState<User[]>([]);
  const [interactions, setInteractions] = useState<InteractionRecord[]>([]);
  const [keyword, setKeyword] = useState('');
  const [storeId, setStoreId] = useState<string>();
  const [vipLevel, setVipLevel] = useState<VipLevel>();
  const [salesId, setSalesId] = useState<string>();
  const [batchSalesId, setBatchSalesId] = useState<string>();
  const [selectedRowKeys, setSelectedRowKeys] = useState<React.Key[]>([]);
  const [manualOpen, setManualOpen] = useState(false);
  const [manualCustomerId, setManualCustomerId] = useState<string>();
  const [mergeOpen, setMergeOpen] = useState(false);
  const [mergeSourceId, setMergeSourceId] = useState<string>();
  const [mergeTargetId, setMergeTargetId] = useState<string>();
  const [mergeReason, setMergeReason] = useState('');
  const [createOpen, setCreateOpen] = useState(false);
  const [createSubmitting, setCreateSubmitting] = useState(false);
  const [exporting, setExporting] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [vipPage, storeList, userList, context] = await Promise.all([
        vipService.getVipCustomersPage({
          page,
          pageSize,
          keyword: keyword.trim() || undefined,
          storeId,
          salesId,
          vipLevel
        }),
        storeService.getStores(),
        userService.getUsers(),
        workbenchContextService.getWorkbenchContext()
      ]);
      setCustomers(vipPage.list);
      setTotal(vipPage.total);
      setStores(storeList);
      setUsers(userList);
      setInteractions(context.interactions);
      if (!isBackendApiEnabled()) {
        const customerList = await customerService.getCustomers();
        setAllCustomers(customerList);
      }
    } finally {
      setLoading(false);
    }
  }, [keyword, page, pageSize, salesId, storeId, vipLevel]);

  const loadManualOptions = async () => {
    const result = await customerService.getCustomersPage({ page: 1, pageSize: 200, vipLevel: '非VIP' });
    setAllCustomers(result.list);
  };

  const loadMergeOptions = async () => {
    const result = await customerService.getCustomersPage({ page: 1, pageSize: 500 });
    setAllCustomers(result.list);
  };

  useEffect(() => {
    void load();
  }, [load]);

  const filtered = useMemo(() => {
    const list = isBackendApiEnabled()
      ? customers.filter((item) => matchesValueFilter(item, vipLevel))
      : customers
          .filter((item) => !keyword || item.name.includes(keyword) || item.phone.includes(keyword) || item.companyName?.includes(keyword))
          .filter((item) => !storeId || item.storeId === storeId)
          .filter((item) => matchesValueFilter(item, vipLevel))
          .filter((item) => !salesId || item.salesId === salesId);
    return [...list].sort((a, b) => b.totalSpend - a.totalSpend);
  }, [customers, keyword, salesId, storeId, vipLevel]);
  const latestInteractionByCustomerId = useMemo(() => {
    const map = new Map<string, InteractionRecord>();
    interactions.forEach((item) => {
      const current = map.get(item.customerId);
      if (!current || new Date(item.createdAt).getTime() > new Date(current.createdAt).getTime()) map.set(item.customerId, item);
    });
    return map;
  }, [interactions]);

  const canAssign = Boolean(currentUser && ['boss', 'admin', 'store_manager', 'system_admin'].includes(currentUser.role));
  const pageCopy = (() => {
    if (currentUser?.role === 'sales') {
      return {
        title: '我的客户',
        subtitle: '只展示已分配给你的VIP客户；从这里进入客户详情、查看画像和跟进记录。'
      };
    }
    if (currentUser?.role === 'store_manager') {
      return {
        title: '本店VIP客户',
        subtitle: '查看本店高价值客户、销售归属和风险状态；未分配客户请进入客户分配。'
      };
    }
    return {
      title: 'VIP客户池',
      subtitle: '高价值客户识别、分层和归属管理；进入VIP池后必须分配专属销售。'
    };
  })();
  const salesOptions = users
    .filter((user) => user.role === 'sales')
    .filter((user) => currentUser?.role !== 'store_manager' || user.storeId === currentUser.storeId)
    .map((user) => ({ label: `${user.name} / ${stores.find((store) => store.id === user.storeId)?.name}`, value: user.id }));
  const storeOptions = stores
    .filter((store) => currentUser?.role !== 'store_manager' || store.id === currentUser.storeId)
    .map((store) => ({ label: store.name, value: store.id }));
  const manualVipOptions = allCustomers
    .filter((customer) => customer.vipLevel === '非VIP')
    .filter((customer) => currentUser?.role !== 'store_manager' || customer.storeId === currentUser.storeId)
    .map((customer) => ({ label: `${customer.name} / ${formatPhoneByRole(customer.phone, currentUser)} / ${stores.find((store) => store.id === customer.storeId)?.name}`, value: customer.id }));
  const mergeCustomerOptions = allCustomers
    .filter((customer) => currentUser?.role !== 'store_manager' || customer.storeId === currentUser.storeId)
    .map((customer) => ({
      label: `${customer.name} / ${formatPhoneByRole(customer.phone, currentUser)} / ${customer.memberId || '无会员编号'} / ${stores.find((store) => store.id === customer.storeId)?.name}`,
      value: customer.id
    }));

  const downloadCsv = (content: string, fileName: string) => {
    const url = URL.createObjectURL(new Blob([`\uFEFF${content}`], { type: 'text/csv;charset=utf-8;' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = fileName;
    link.click();
    URL.revokeObjectURL(url);
  };

  const exportCustomers = async () => {
    if (!canExportData(currentUser)) {
      createOperationAudit({
        module: '客户运营',
        action: '导出VIP客户拦截',
        targetType: '系统',
        summary: `${currentUser?.roleName || '未知角色'}无权导出VIP客户列表`,
        result: '拦截'
      });
      message.warning('当前角色无权导出客户列表');
      return;
    }
    setExporting(true);
    try {
      const governedExport = await dataGovernanceService.exportVipCustomers({ keyword, storeId, vipLevel, salesId });
      if (governedExport?.content && governedExport.status === 'approved') {
        downloadCsv(governedExport.content, governedExport.fileName || `vip-customers-${Date.now()}.csv`);
        message.success(`客户列表已导出，并写入审计水印：${governedExport.rowCount}条`);
        return;
      }
    } catch (error) {
      if (error instanceof ApiRequestError) {
        message.warning(error.message || '导出被权限策略拦截');
        return;
      }
      message.error('导出失败，请稍后重试');
      return;
    } finally {
      setExporting(false);
    }

    const header = ['客户', '手机号', '客户价值/身份', '门店', '专属销售', '累计消费', '消费次数', '风险'];
    const rows = filtered.map((customer) => [
      customer.name,
      formatPhoneByRole(customer.phone, currentUser),
      getCustomerValueSummary(customer),
      stores.find((store) => store.id === customer.storeId)?.name || '',
      users.find((user) => user.id === customer.salesId)?.name || '',
      formatMoneyByRole(customer.totalSpend, currentUser),
      customer.consumeCount,
      customer.riskLevel
    ]);
    const csv = [header, ...rows].map((row) => row.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(',')).join('\n');
    downloadCsv(csv, `vip-customers-${Date.now()}.csv`);
    createOperationAudit({
      module: '客户运营',
      action: '导出VIP客户',
      targetType: '系统',
      after: `${filtered.length}条`,
      summary: `已按当前筛选条件导出${filtered.length}个VIP客户`
    });
    message.success('客户列表已导出');
  };

  const splitTags = (value?: string) =>
    Array.from(new Set(String(value || '').split(/[，,;；、\s]+/).map((item) => item.trim()).filter(Boolean)));

	  const submitCreateCustomer = async () => {
	    const values = await createForm.validateFields();
	    const totalSpend = 0;
	    const vipLevel: VipLevel = values.isEnterprise ? '企业VIP' : '待确认VIP';
	    const tags = Array.from(new Set([
	      ...splitTags(values.tags),
	      values.isEnterprise ? '企业客户' : 'CRM重点客户',
	      values.salesId ? undefined : '待分配专属销售'
	    ].filter(Boolean) as string[]));
    setCreateSubmitting(true);
    try {
      const created = await customerService.createCustomer({
        name: values.name.trim(),
        phone: values.phone.trim(),
        memberId: values.memberId?.trim(),
        storeId: values.storeId,
        salesId: values.salesId,
        source: values.source?.trim() || '手动录入',
        tags,
        vipLevel,
        isEnterprise: Boolean(values.isEnterprise),
        companyName: values.companyName?.trim(),
        totalSpend,
        consumeCount: 0,
        avgOrderAmount: 0,
        profile: {
          birthday: normalizeBirthday(values.birthday),
          companyName: values.companyName?.trim(),
          importantRemark: values.importantRemark?.trim(),
          familyBirthdays: [],
          attachmentUrls: []
        },
        preference: {
          taste: [],
          allergies: [],
          avoidFood: [],
          favoriteDishes: [],
          companions: [],
          serviceRequests: []
        }
      });
      message.success(values.isEnterprise ? '企业客户已创建并进入VIP池' : '客户已创建并进入待确认VIP池');
      setCreateOpen(false);
      createForm.resetFields();
      await load();
      if (created?.id) navigate(`/customers/${created.id}`);
    } finally {
      setCreateSubmitting(false);
    }
  };

  const submitMergeCustomer = async () => {
    if (!mergeSourceId || !mergeTargetId) {
      message.warning('请选择源客户和保留客户');
      return;
    }
    if (mergeSourceId === mergeTargetId) {
      message.warning('源客户和保留客户不能相同');
      return;
    }
    if (mergeReason.trim().length < 6) {
      message.warning('请填写至少6个字的合并原因');
      return;
    }
    await customerService.mergeCustomer(mergeSourceId, mergeTargetId, mergeReason.trim());
    message.success('客户主档案已合并，源客户已归并到保留客户');
    setMergeOpen(false);
    setMergeSourceId(undefined);
    setMergeTargetId(undefined);
    setMergeReason('');
    await load();
  };

  const columns: ColumnsType<Customer> = [
    {
      title: '客户',
      dataIndex: 'name',
      fixed: 'left',
      render: (_, record) => (
        <Space direction="vertical" size={2}>
          <Button type="link" style={{ padding: 0 }} onClick={() => navigate(`/customers/${record.id}`)}>
            {record.name}
          </Button>
          <span className="muted small-text">{formatPhoneByRole(record.phone, currentUser)}</span>
        </Space>
      )
    },
    {
      title: '客户价值/身份',
      dataIndex: 'vipLevel',
      render: (_, record) => <CustomerValueTags customer={record} />
    },
    { title: '门店', dataIndex: 'storeId', render: (value) => stores.find((store) => store.id === value)?.name },
    { title: '专属销售', dataIndex: 'salesId', render: (value) => users.find((user) => user.id === value)?.name || <Tag color="red">待分配销售</Tag> },
    { title: '累计消费', dataIndex: 'totalSpend', sorter: (a, b) => a.totalSpend - b.totalSpend, render: (value) => formatMoneyByRole(value, currentUser) },
    { title: '消费次数', dataIndex: 'consumeCount', sorter: (a, b) => a.consumeCount - b.consumeCount },
    { title: '最近消费', dataIndex: 'recentConsumeAt', sorter: (a, b) => String(a.recentConsumeAt).localeCompare(String(b.recentConsumeAt)), render: formatDate },
    { title: '最近跟进', render: (_, record) => formatDate(latestInteractionByCustomerId.get(record.id)?.createdAt) },
    { title: '风险', dataIndex: 'riskLevel', render: (value) => <StatusBadge status={value} /> },
    { title: '标签', dataIndex: 'tags', render: (tags: string[]) => tags.slice(0, 3).map((tag) => <Tag key={tag}>{tag}</Tag>) },
    {
      title: '操作',
      fixed: 'right',
      render: (_, record) => (
        <Space>
          <Button size="small" onClick={() => navigate(`/customers/${record.id}`)}>
            详情
          </Button>
          <Select
            size="small"
            placeholder="人工标记"
            style={{ width: 130 }}
            disabled={!canAssign}
            options={vipLevels.map((level) => ({ label: getVipLevelDisplayName(level), value: level }))}
            onChange={async (level) => {
              await vipService.manualMarkVip(record.id, level);
              message.success('VIP等级已更新');
              await load();
            }}
          />
        </Space>
      )
    }
  ];

  return (
    <div className="page">
      <div className="page-header">
        <div>
          <h1 className="page-title">{pageCopy.title}</h1>
          <div className="page-subtitle">{pageCopy.subtitle}</div>
        </div>
        <Space>
	          {canAssign && <Button icon={<UserSwitchOutlined />} onClick={() => navigate('/assignments')}>进入分配中心</Button>}
	          {canAssign && <Button icon={<PlusOutlined />} type="primary" onClick={() => setCreateOpen(true)}>新增客户入池</Button>}
	          {canAssign && <Button icon={<PlusOutlined />} onClick={() => setManualOpen(true)}>添加待确认VIP</Button>}
	          {canAssign && <Button onClick={() => setMergeOpen(true)}>合并客户</Button>}
	          {canExportData(currentUser) && <Button icon={<DownloadOutlined />} loading={exporting} onClick={exportCustomers}>导出客户列表</Button>}
        </Space>
      </div>

      <Card>
        <Space wrap className="toolbar">
	          <Input.Search
	            placeholder="搜索客户/手机号/企业"
	            allowClear
	            value={keyword}
	            onChange={(event) => {
	              setKeyword(event.target.value);
	              setPage(1);
	              setSelectedRowKeys([]);
	            }}
	            onSearch={(value) => {
	              setKeyword(value);
	              setPage(1);
	              setSelectedRowKeys([]);
	            }}
	            style={{ width: 260 }}
	          />
          {currentUser?.role !== 'sales' && (
            <Select
              allowClear
              placeholder="门店"
              style={{ width: 220 }}
              options={stores.map((store) => ({ label: store.name, value: store.id }))}
	              onChange={(value) => {
	                setStoreId(value);
	                setPage(1);
	                setSelectedRowKeys([]);
	              }}
	            />
	          )}
          <Select
            allowClear
            placeholder="客户价值/身份"
            style={{ width: 170 }}
            options={vipLevels.map((level) => ({ label: getVipLevelDisplayName(level), value: level }))}
	            onChange={(value) => {
	              setVipLevel(value);
	              setPage(1);
	              setSelectedRowKeys([]);
	            }}
	          />
          {currentUser?.role !== 'sales' && (
            <Select
              allowClear
              placeholder="专属销售"
              style={{ width: 220 }}
              options={salesOptions}
	              onChange={(value) => {
	                setSalesId(value);
	                setPage(1);
	                setSelectedRowKeys([]);
	              }}
	            />
          )}
          {canAssign && (
            <>
              <Select allowClear placeholder="批量分配给" style={{ width: 220 }} options={salesOptions} value={batchSalesId} onChange={setBatchSalesId} />
              <Button
                type="primary"
                icon={<UserSwitchOutlined />}
                disabled={selectedRowKeys.length === 0 || !batchSalesId}
                onClick={async () => {
                  if (!batchSalesId) {
                    message.warning('请先选择要分配的销售');
                    return;
                  }
	                  const result = await vipService.batchAssignSales(selectedRowKeys as string[], batchSalesId);
	                  if (!result.success) {
	                    message.warning('当前角色无权分配这些客户，或目标销售不属于当前门店');
	                    return;
	                  }
	                  if (result.failedCount > 0) {
	                    message.warning(`批量分配完成：成功 ${result.successCount} 个，失败 ${result.failedCount} 个`);
	                    setSelectedRowKeys(result.skippedCustomerIds);
	                  } else {
	                    message.success(`已批量分配 ${result.successCount} 个客户`);
	                    setSelectedRowKeys([]);
	                  }
	                  setBatchSalesId(undefined);
	                  await load();
	                }}
              >
                批量分配销售
              </Button>
            </>
          )}
        </Space>
      </Card>

      <Table
        rowKey="id"
        loading={loading}
        columns={columns}
        dataSource={filtered}
        rowSelection={canAssign ? { selectedRowKeys, onChange: setSelectedRowKeys } : undefined}
        scroll={{ x: 1400 }}
        pagination={{
          current: page,
          pageSize,
          total: isBackendApiEnabled() ? total : filtered.length,
          showSizeChanger: true,
          showTotal: (value) => `共 ${value} 位VIP客户`,
          onChange: (nextPage, nextSize) => {
            setPage(nextPage);
            setPageSize(nextSize);
          }
        }}
      />
      <Modal
	        title="新增客户入池"
        open={createOpen}
        onCancel={() => setCreateOpen(false)}
        onOk={submitCreateCustomer}
        confirmLoading={createSubmitting}
        okText="创建客户"
        width={720}
        afterOpenChange={(open) => {
          if (open) {
	            createForm.setFieldsValue({
	              source: '手动录入',
	              storeId: currentUser?.role === 'store_manager' ? currentUser.storeId : undefined,
	              isEnterprise: false
	            });
          }
        }}
      >
        <Form form={createForm} layout="vertical">
          <div className="responsive-grid">
            <Form.Item label="客户姓名" name="name" rules={[{ required: true, message: '请输入客户姓名' }]}>
              <Input placeholder="例如：王先生" />
            </Form.Item>
	            <Form.Item
	              label="手机号"
	              name="phone"
	              rules={[
	                { required: true, message: '请输入手机号' },
	                { pattern: phoneRule, message: '请输入11位有效手机号' }
	              ]}
	            >
	              <Input placeholder="用于 CRM/POS 数据匹配" />
	            </Form.Item>
            <Form.Item label="所属门店" name="storeId" rules={[{ required: true, message: '请选择门店' }]}>
              <Select options={storeOptions} placeholder="选择门店" />
            </Form.Item>
            <Form.Item label="专属销售" name="salesId">
              <Select allowClear options={salesOptions} placeholder="可稍后分配" />
            </Form.Item>
            <Form.Item label="会员编号" name="memberId">
              <Input placeholder="可选，优先用于 CRM/POS 匹配" />
            </Form.Item>
            <Form.Item label="客户来源" name="source">
              <Input placeholder="手动录入" />
            </Form.Item>
            <Form.Item label="企业客户" name="isEnterprise" valuePropName="checked">
              <Switch />
            </Form.Item>
            <Form.Item label="公司名称" name="companyName">
              <Input placeholder="企业客户可填写" />
            </Form.Item>
		            <Form.Item label="生日" name="birthday">
		              <DatePicker style={{ width: '100%' }} />
	            </Form.Item>
          </div>
          <Form.Item label="标签" name="tags">
            <Input placeholder="用逗号、顿号或空格分隔" />
          </Form.Item>
          <Form.Item label="重要备注" name="importantRemark">
            <Input.TextArea rows={3} placeholder="客户忌口、座位、服务偏好等" />
          </Form.Item>
        </Form>
	      </Modal>
	      <Modal
	        title="合并客户主档案"
	        open={mergeOpen}
	        onCancel={() => setMergeOpen(false)}
	        onOk={submitMergeCustomer}
	        okText="确认合并"
	        afterOpenChange={(open) => {
	          if (open) void loadMergeOptions();
	        }}
	      >
	        <Space direction="vertical" size={12} style={{ width: '100%' }}>
	          <Alert
	            type="warning"
	            showIcon
	            message="源客户会被归并到保留客户"
	            description="消费、任务、互动、会员、支付、短信和企微记录会改挂到保留客户，合并后源客户不再保留为独立主档。"
	          />
	          <div>
	            <div className="small-text muted" style={{ marginBottom: 6 }}>源客户</div>
	            <Select
	              showSearch
	              allowClear
	              optionFilterProp="label"
	              placeholder="选择要归并的重复客户"
	              style={{ width: '100%' }}
	              value={mergeSourceId}
	              options={mergeCustomerOptions.filter((item) => item.value !== mergeTargetId)}
	              onChange={setMergeSourceId}
	            />
	          </div>
	          <div>
	            <div className="small-text muted" style={{ marginBottom: 6 }}>保留客户</div>
	            <Select
	              showSearch
	              allowClear
	              optionFilterProp="label"
	              placeholder="选择合并后保留的客户主档"
	              style={{ width: '100%' }}
	              value={mergeTargetId}
	              options={mergeCustomerOptions.filter((item) => item.value !== mergeSourceId)}
	              onChange={setMergeTargetId}
	            />
	          </div>
	          <Input.TextArea
	            rows={3}
	            value={mergeReason}
	            onChange={(event) => setMergeReason(event.target.value)}
	            placeholder="填写合并原因，例如：手机号和CRM会员编号确认属于同一客户"
	          />
	        </Space>
	      </Modal>
	      <Modal
	        title="添加待确认VIP"
        open={manualOpen}
        onCancel={() => setManualOpen(false)}
        afterOpenChange={(open) => {
          if (open) void loadManualOptions();
        }}
        onOk={async () => {
          if (!manualCustomerId) {
            message.warning('请选择客户');
            return;
          }
          await vipService.manualMarkVip(manualCustomerId, '待确认VIP');
          message.success('客户已加入待确认VIP');
          setManualCustomerId(undefined);
          setManualOpen(false);
          await load();
        }}
      >
        <Select
          showSearch
          allowClear
          optionFilterProp="label"
          placeholder="选择未入池客户"
          style={{ width: '100%' }}
          value={manualCustomerId}
          options={manualVipOptions}
          onChange={setManualCustomerId}
        />
      </Modal>
    </div>
  );
}
