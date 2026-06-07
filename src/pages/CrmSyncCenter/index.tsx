import { CloudSyncOutlined, DownloadOutlined, MergeCellsOutlined, UploadOutlined } from '@ant-design/icons';
import { Alert, Button, Card, Checkbox, Descriptions, Progress, Space, Table, Tabs, Tag, Typography, Upload, message } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import dayjs from 'dayjs';
import { useEffect, useState } from 'react';
import { buildImportErrorCsv, csvEscape, formatCsvFileSizeLimit, MAX_CSV_IMPORT_BYTES, MAX_CSV_IMPORT_ROWS, parseSimpleCsv } from '../../utils/csvImport';
import { downloadTextFile } from '../../utils/download';
import { crmService } from '../../services/crmService';
import { storeService } from '../../services/storeService';
import { useAuthStore } from '../../store/authStore';
import { CrmMember, Store, SyncConfig, SyncLog } from '../../types';
import { formatDateTime } from '../../utils/date';
import { formatPhoneByRole } from '../../utils/fieldAccess';
import './CrmSyncCenter.less';

export default function CrmSyncCenter() {
  const currentUser = useAuthStore((state) => state.currentUser);
  const [config, setConfig] = useState<SyncConfig | null>(null);
  const [members, setMembers] = useState<CrmMember[]>([]);
  const [logs, setLogs] = useState<SyncLog[]>([]);
  const [stores, setStores] = useState<Store[]>([]);
  const [importErrors, setImportErrors] = useState<Array<{ row: number; reason: string }>>([]);
  const [pendingImport, setPendingImport] = useState<{ fileName: string; rows: Record<string, unknown>[] } | null>(null);
  const [importing, setImporting] = useState(false);
  const [createMissingCustomers, setCreateMissingCustomers] = useState(true);

  const load = async () => {
    const [cfg, memberList, logList, storeList] = await Promise.all([crmService.getCrmConfig(), crmService.getCrmMembers(), crmService.getCrmSyncLogs(), storeService.getStores()]);
    setConfig(cfg);
    setMembers(memberList);
    setLogs(logList);
    setStores(storeList);
  };

  useEffect(() => {
    void load();
  }, []);

  const columns: ColumnsType<CrmMember> = [
    { title: '客户姓名', dataIndex: 'name' },
    { title: '手机号', dataIndex: 'phone', render: (value) => formatPhoneByRole(value, currentUser) },
    { title: '会员编号', dataIndex: 'memberNo' },
    { title: '会员等级', dataIndex: 'memberLevel', render: (value) => <Tag color="blue">{value}</Tag> },
    { title: '注册时间', dataIndex: 'registeredAt', render: formatDateTime },
    { title: '所属门店', dataIndex: 'storeId', render: (value) => stores.find((store) => store.id === value)?.name },
    { title: '客户来源', dataIndex: 'source' },
    { title: '企业客户', dataIndex: 'isEnterprise', render: (value, record) => (value ? record.companyName : '否') },
    { title: '客户标签', dataIndex: 'tags', render: (values) => values.slice(0, 3).map((value: string) => <Tag key={value}>{value}</Tag>) },
    { title: '会员权益', dataIndex: 'benefits', render: (values) => values.map((value: string) => <Tag key={value}>{value}</Tag>) },
    { title: '状态', dataIndex: 'status' },
	    {
	      title: '操作',
	      render: (_, record) => (
	        <Button
	          size="small"
	          icon={<MergeCellsOutlined />}
	          disabled={!record.customerId}
	          onClick={async () => {
	            if (!record.customerId) {
	              message.warning('该会员尚未匹配客户，请先通过手机号或会员编号匹配到客户主档');
	              return;
	            }
	            await crmService.mergeCrmCustomer(record.id, record.customerId);
	            message.success('客户已合并');
	            await load();
	          }}
	        >
	          {record.customerId ? '合并客户' : '待确认'}
	        </Button>
	      )
	    }
  ];
  const latestLog = [...logs].sort((a, b) => dayjs(b.startedAt).valueOf() - dayjs(a.startedAt).valueOf())[0];
  const totalSynced = latestLog ? latestLog.successCount + latestLog.failedCount : 0;
  const latestSuccessRate = totalSynced ? Math.round((latestLog.successCount / totalSynced) * 100) : 100;
  const matchedMembers = members.filter((member) => member.customerId);
  const pendingMembers = members.filter((member) => !member.customerId);
  const frozenMembers = members.filter((member) => member.status !== '正常');
  const enterpriseMembers = members.filter((member) => member.isEnterprise);
  const recentMembers = [...members]
    .sort((a, b) => {
      const statusScore = (b.status !== '正常' ? 2 : 0) - (a.status !== '正常' ? 2 : 0);
      const pendingScore = (!b.customerId ? 1 : 0) - (!a.customerId ? 1 : 0);
      return statusScore || pendingScore || dayjs(b.registeredAt).valueOf() - dayjs(a.registeredAt).valueOf();
    })
    .slice(0, 8);
  const requiredMappings = config?.fieldMappings.filter((item) => item.required).length || 0;

	  const downloadTemplate = () => {
	    const store = stores[0];
	    const header = ['姓名', '手机号', '会员编号', '会员等级', '注册时间', '门店ID', '门店名称', '企业客户', '公司名称', '生日', '标签', '权益', '储值余额', '积分', '券包数量', '历史备注', '状态'];
	    const sample = ['张三', '13800000000', 'CRM001', '金卡', '2026-06-01 12:00:00', store?.id || 'store-001', store?.name || '老友批萨门店', '否', '', '1988-06-08', '高价值;生日关怀', '生日券;会员折扣', '1200', '300', '2', '历史偏好备注', '正常'];
	    downloadTextFile([header, sample].map((row) => row.map(csvEscape).join(',')).join('\n'), 'crm-member-import-template.csv', 'text/csv;charset=utf-8');
	  };

  const confirmImport = async () => {
    if (!pendingImport) {
      message.warning('请先上传CRM会员CSV');
      return;
    }
    setImporting(true);
    try {
      const result = await crmService.uploadCrmFile({ ...pendingImport, createMissingCustomers });
      setImportErrors(result.errorRows);
      const customerSummary = createMissingCustomers
        ? `，新建主档 ${result.createdCustomerCount || 0} 个，已匹配 ${result.matchedCustomerCount || 0} 个，待确认 ${result.pendingCustomerCount || 0} 个`
        : `，已匹配 ${result.matchedCustomerCount || 0} 个，待确认 ${result.pendingCustomerCount || 0} 个`;
      if (result.failedCount > 0) {
        message.warning(`CRM会员导入完成：成功 ${result.successCount} 行，失败 ${result.failedCount} 行${customerSummary}`);
      } else {
        message.success(`CRM会员导入成功：${result.successCount} 行${customerSummary}`);
      }
	      setPendingImport(null);
	      await load();
	    } catch (error) {
	      message.error(error instanceof Error ? error.message : 'CRM会员导入失败');
	    } finally {
	      setImporting(false);
	    }
  };

  const overview = (
    <div className="crm-sync-layout">
      <Card title="导入健康">
        <div className="crm-health-panel">
          <Progress type="dashboard" percent={latestSuccessRate} strokeColor={latestLog?.failedCount ? '#dc6803' : '#039855'} />
          <div>
            <Typography.Text strong>{latestLog?.status || '待导入'}</Typography.Text>
            <span>最近导入：{formatDateTime(latestLog?.startedAt || config?.lastSyncAt)}</span>
            <span>成功 {latestLog?.successCount || 0} / 失败 {latestLog?.failedCount || 0}</span>
            <Alert
              showIcon
              type={latestLog?.failedCount ? 'warning' : 'success'}
              message={latestLog?.failedCount ? '存在CRM导入失败记录' : 'CRM导入状态正常'}
            />
          </div>
        </div>
      </Card>
      <Card title="客户合并状态">
        <div className="crm-kpi-grid">
          <div><span>CRM会员</span><strong>{members.length}</strong></div>
          <div><span>已合并主档</span><strong>{matchedMembers.length}</strong></div>
          <div><span>待确认合并</span><strong>{pendingMembers.length}</strong></div>
          <div><span>企业会员</span><strong>{enterpriseMembers.length}</strong></div>
          <div><span>异常状态</span><strong>{frozenMembers.length}</strong></div>
          <div><span>必填映射</span><strong>{requiredMappings}</strong></div>
        </div>
      </Card>
      <Card title="待处理会员" className="crm-member-panel">
        <div className="crm-member-list">
          {recentMembers.map((member) => (
            <div className={`crm-member-card ${member.status !== '正常' ? 'warning' : !member.customerId ? 'pending' : 'matched'}`} key={member.id}>
              <div className="crm-member-head">
                <Space wrap size={6}>
                  <Typography.Text strong>{member.name}</Typography.Text>
                  <Tag color="blue">{member.memberLevel}</Tag>
                  <Tag color={member.customerId ? 'green' : 'orange'}>{member.customerId ? '已合并' : '待确认'}</Tag>
                  {member.status !== '正常' && <Tag color="red">{member.status}</Tag>}
                </Space>
              </div>
              <div className="crm-member-meta">
                <span>{formatPhoneByRole(member.phone, currentUser)}</span>
                <span>{stores.find((store) => store.id === member.storeId)?.name}</span>
                <span>{formatDateTime(member.registeredAt)}</span>
              </div>
              <Typography.Paragraph className="crm-member-tags" ellipsis={{ rows: 1 }}>
                {[...member.tags.slice(0, 3), ...member.benefits.slice(0, 2)].join(' / ')}
              </Typography.Paragraph>
              <Space wrap>
                {member.isEnterprise && <Tag color="purple">{member.companyName || '企业客户'}</Tag>}
                <Tag>{member.source}</Tag>
                {member.customerId && (
                  <Button
                    size="small"
                    icon={<MergeCellsOutlined />}
                    onClick={async () => {
                      await crmService.mergeCrmCustomer(member.id, member.customerId!);
                      message.success('客户主档已确认合并');
                      await load();
                    }}
                  >
                    确认合并
                  </Button>
                )}
              </Space>
            </div>
          ))}
        </div>
      </Card>
      <Card title="异常会员" className="crm-exception-panel">
        {frozenMembers.length ? (
          <div className="crm-exception-list">
            {frozenMembers.slice(0, 6).map((member) => (
              <div key={member.id}>
                <Tag color="red">{member.status}</Tag>
                <strong>{member.name}</strong>
                <span>{member.historyRemark}</span>
              </div>
            ))}
          </div>
        ) : (
          <Alert showIcon type="success" message="当前没有冻结或注销会员" />
        )}
      </Card>
    </div>
  );

  return (
    <div className="page crm-sync-page">
      <div className="page-header">
        <div>
          <h1 className="page-title">CRM会员导入</h1>
          <div className="page-subtitle">会员资料、等级权益、客户匹配、合并处理；接口参数确认前使用CSV导入。</div>
        </div>
        <Space>
          <Checkbox checked={createMissingCustomers} onChange={(event) => setCreateMissingCustomers(event.target.checked)}>
            创建缺失客户主档
          </Checkbox>
          <Button icon={<DownloadOutlined />} onClick={downloadTemplate}>下载CRM导入模板</Button>
          <Upload
            showUploadList={false}
	            accept=".csv,.txt"
	            beforeUpload={async (file) => {
	              if (file.size > MAX_CSV_IMPORT_BYTES) {
	                message.warning(`CSV文件不能超过 ${formatCsvFileSizeLimit()}`);
	                return false;
	              }
	              try {
	                const text = await file.text();
	                const rows = parseSimpleCsv(text);
	                if (!rows.length) {
	                  message.warning('文件为空或格式不正确，请使用带表头的 CSV');
	                  return false;
	                }
	                if (rows.length > MAX_CSV_IMPORT_ROWS) {
	                  message.warning(`单次最多导入 ${MAX_CSV_IMPORT_ROWS} 行`);
	                  return false;
	                }
	                setPendingImport({ fileName: file.name, rows });
	                setImportErrors([]);
	                message.success(`已读取 ${rows.length} 行，请确认导入`);
	              } catch (error) {
	                message.error(error instanceof Error ? error.message : 'CSV解析失败');
	              }
	              return false;
	            }}
          >
            <Button icon={<UploadOutlined />}>上传会员 CSV</Button>
          </Upload>
          {importErrors.length > 0 && (
            <Button
	              onClick={() => {
	                downloadTextFile(buildImportErrorCsv(importErrors), `crm-import-errors-${Date.now()}.csv`, 'text/csv;charset=utf-8');
	              }}
	            >
              下载错误行
            </Button>
          )}
          <Button type="primary" icon={<CloudSyncOutlined />} loading={importing} disabled={!pendingImport} onClick={confirmImport}>
            确认导入{pendingImport ? `（${pendingImport.rows.length}行）` : ''}
          </Button>
        </Space>
      </div>
      <Alert
        showIcon
        type="info"
        message="接口已预留，当前阶段使用CSV/手工录入，待客户授权参数确认后启用接口同步。"
      />
      <Card title="CRM接口预留配置">
        <Descriptions bordered size="small" column={2}>
          <Descriptions.Item label="配置状态">{config?.configured ? '已配置' : '未配置'}</Descriptions.Item>
          <Descriptions.Item label="接入状态">{config?.configured ? '接口参数已配置' : '接口预留，待授权参数'}</Descriptions.Item>
          <Descriptions.Item label="同步频率">{config?.syncFrequency}</Descriptions.Item>
          <Descriptions.Item label="最近导入/同步">{formatDateTime(config?.lastSyncAt)}</Descriptions.Item>
        </Descriptions>
      </Card>
      <Tabs
        items={[
          { key: 'overview', label: '合并作战台', children: overview },
          { key: 'members', label: '会员资料导入', children: <Table rowKey="id" columns={columns} dataSource={members} scroll={{ x: 1500 }} /> },
          { key: 'mapping', label: '字段映射', children: <Table rowKey="id" dataSource={config?.fieldMappings || []} columns={[
            { title: 'CRM源字段', dataIndex: 'sourceField' },
            { title: '系统字段', dataIndex: 'targetField' },
            { title: '必填', dataIndex: 'required', render: (value) => (value ? <Tag color="red">必填</Tag> : <Tag>可选</Tag>) },
            { title: '样例值', dataIndex: 'example' }
          ]} /> },
          { key: 'logs', label: '导入/同步日志', children: <Table rowKey="id" dataSource={logs} columns={[
            { title: '开始时间', dataIndex: 'startedAt', render: formatDateTime },
            { title: '状态', dataIndex: 'status' },
            { title: '成功', dataIndex: 'successCount' },
            { title: '失败', dataIndex: 'failedCount' },
            { title: '错误日志', dataIndex: 'errorMessage' }
          ]} /> }
        ]}
      />
    </div>
  );
}
