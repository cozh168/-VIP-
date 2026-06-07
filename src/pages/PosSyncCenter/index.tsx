import { CloudSyncOutlined, DownloadOutlined, UploadOutlined } from '@ant-design/icons';
import { Alert, Button, Card, Descriptions, Progress, Space, Table, Tabs, Tag, Typography, Upload, message } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import dayjs from 'dayjs';
import { useEffect, useState } from 'react';
import { buildImportErrorCsv, formatCsvFileSizeLimit, MAX_CSV_IMPORT_BYTES, MAX_CSV_IMPORT_ROWS, parseSimpleCsv } from '../../utils/csvImport';
import { downloadTextFile } from '../../utils/download';
import { posService } from '../../services/posService';
import { storeService } from '../../services/storeService';
import { useAuthStore } from '../../store/authStore';
import { PosOrder, Store, SyncConfig, SyncLog } from '../../types';
import { formatDateTime } from '../../utils/date';
import { formatMoneyByRole, formatPhoneByRole } from '../../utils/fieldAccess';
import './PosSyncCenter.less';

export default function PosSyncCenter() {
  const currentUser = useAuthStore((state) => state.currentUser);
  const [config, setConfig] = useState<SyncConfig | null>(null);
  const [orders, setOrders] = useState<PosOrder[]>([]);
  const [logs, setLogs] = useState<SyncLog[]>([]);
  const [stores, setStores] = useState<Store[]>([]);
  const [importErrors, setImportErrors] = useState<Array<{ row: number; reason: string }>>([]);
  const [pendingImport, setPendingImport] = useState<{ fileName: string; rows: Record<string, unknown>[] } | null>(null);
  const [importing, setImporting] = useState(false);

  const load = async () => {
    const [cfg, orderList, logList, storeList] = await Promise.all([posService.getPosConfig(), posService.getPosOrders(), posService.getPosSyncLogs(), storeService.getStores()]);
    setConfig(cfg);
    setOrders(orderList);
    setLogs(logList);
    setStores(storeList);
  };

  useEffect(() => {
    void load();
  }, []);

  const orderColumns: ColumnsType<PosOrder> = [
    { title: '订单号', dataIndex: 'orderNo' },
    { title: '手机号', dataIndex: 'phone', render: (value) => formatPhoneByRole(value, currentUser) },
    { title: '会员ID', dataIndex: 'memberId' },
    { title: '门店', dataIndex: 'storeId', render: (value) => stores.find((store) => store.id === value)?.name },
    { title: '消费时间', dataIndex: 'consumedAt', render: formatDateTime },
    { title: '消费金额', dataIndex: 'amount', render: (value) => formatMoneyByRole(value, currentUser) },
    { title: '实付金额', dataIndex: 'paidAmount', render: (value) => formatMoneyByRole(value, currentUser) },
    { title: '菜品明细', render: (_, record) => record.dishes.map((dish) => <Tag key={dish.id}>{dish.name} x{dish.quantity}</Tag>) },
    { title: '支付方式', dataIndex: 'paymentMethod' },
    { title: '桌台', dataIndex: 'tableNo' },
    { title: '收银员', dataIndex: 'cashier' }
  ];
  const latestLog = [...logs].sort((a, b) => dayjs(b.startedAt).valueOf() - dayjs(a.startedAt).valueOf())[0];
  const totalSynced = latestLog ? latestLog.successCount + latestLog.failedCount : 0;
  const latestSuccessRate = totalSynced ? Math.round((latestLog!.successCount / totalSynced) * 100) : 100;
  const failedLogs = logs.filter((log) => log.failedCount > 0);
  const todayOrders = orders.filter((order) => dayjs(order.consumedAt).isSame(dayjs(), 'day'));
  const totalPaidAmount = todayOrders.reduce((sum, order) => sum + order.paidAmount, 0);
  const recentOrders = [...orders].sort((a, b) => dayjs(b.consumedAt).valueOf() - dayjs(a.consumedAt).valueOf()).slice(0, 6);
  const requiredMappings = config?.fieldMappings.filter((item) => item.required).length || 0;
  const mappedFields = config?.fieldMappings.length || 0;

  const downloadTemplate = () => {
    const header = ['订单号', '手机号', '会员编号', '门店ID', '门店名称', '消费时间', '消费金额', '实付金额', '菜品明细', '支付方式', '桌台', '收银员'];
    const sample = ['POS202606050001', '13800000000', 'CRM0001', stores[0]?.id || 'store-001', stores[0]?.name || '老友批萨门店', '2026-06-05 19:30:00', '268', '258', '榴莲披萨*1*158;意面*2*110', '微信支付', 'A08', '张三'];
    const csv = [header, sample].map((row) => row.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(',')).join('\n');
    downloadTextFile(csv, 'pos-orders-import-template.csv', 'text/csv;charset=utf-8');
  };

  const confirmImport = async () => {
    if (!pendingImport) {
      message.warning('请先上传消费 CSV');
      return;
    }
    setImporting(true);
    try {
      const result = await posService.uploadPosFile(pendingImport);
      setImportErrors(result.errorRows);
      setPendingImport(null);
	      if (result.failedCount > 0) {
	        message.warning(`POS消费导入完成：成功 ${result.successCount} 行，失败 ${result.failedCount} 行`);
	      } else {
	        message.success(`POS消费导入成功：${result.successCount} 行`);
	      }
	      await load();
	    } catch (error) {
	      message.error(error instanceof Error ? error.message : 'POS消费导入失败');
	    } finally {
	      setImporting(false);
	    }
  };

  const overview = (
    <div className="pos-sync-layout">
      <Card title="导入健康">
        <div className="pos-health-panel">
          <Progress type="dashboard" percent={latestSuccessRate} strokeColor={failedLogs.length ? '#dc6803' : '#039855'} />
          <div>
            <Typography.Text strong>{latestLog?.status || '待导入'}</Typography.Text>
            <span>最近导入：{formatDateTime(latestLog?.startedAt || config?.lastSyncAt)}</span>
            <span>成功 {latestLog?.successCount || 0} / 失败 {latestLog?.failedCount || 0}</span>
            <Alert
              showIcon
              type={failedLogs.length ? 'warning' : 'success'}
              message={failedLogs.length ? `存在 ${failedLogs.length} 条失败导入日志` : 'POS导入状态正常'}
            />
          </div>
        </div>
      </Card>
      <Card title="今日入账">
        <div className="pos-kpi-grid">
          <div><span>今日订单</span><strong>{todayOrders.length}</strong></div>
          <div><span>今日实收</span><strong>{formatMoneyByRole(totalPaidAmount, currentUser)}</strong></div>
          <div><span>字段映射</span><strong>{mappedFields}</strong></div>
          <div><span>必填字段</span><strong>{requiredMappings}</strong></div>
        </div>
      </Card>
      <Card title="最近消费入账" className="pos-recent-card">
        <div className="pos-order-list">
          {recentOrders.map((order) => (
            <div className="pos-order-card" key={order.id}>
              <div className="pos-order-head">
                <strong>{order.orderNo}</strong>
                <Tag>{stores.find((store) => store.id === order.storeId)?.name}</Tag>
              </div>
              <div className="pos-order-money">
                <span>实收</span>
                <strong>{formatMoneyByRole(order.paidAmount, currentUser)}</strong>
              </div>
              <div className="pos-order-meta">
                <span>{formatDateTime(order.consumedAt)}</span>
                <span>{order.paymentMethod}</span>
                <span>{order.tableNo}</span>
              </div>
              <Space wrap size={4}>
                {order.dishes.slice(0, 3).map((dish) => <Tag key={dish.id}>{dish.name} x{dish.quantity}</Tag>)}
              </Space>
            </div>
          ))}
        </div>
      </Card>
      <Card title="失败日志" className="pos-error-card">
        {failedLogs.length ? (
          <div className="pos-error-list">
            {failedLogs.slice(0, 5).map((log) => (
              <div key={log.id}>
                <Tag color="red">失败 {log.failedCount}</Tag>
                <span>{formatDateTime(log.startedAt)}</span>
                <Typography.Paragraph ellipsis={{ rows: 1 }}>{log.errorMessage || '存在失败数据行，需检查字段映射或原始订单'}</Typography.Paragraph>
              </div>
            ))}
          </div>
        ) : (
          <Alert showIcon type="success" message="当前没有失败日志" />
        )}
      </Card>
    </div>
  );

  return (
    <div className="page pos-sync-page">
      <div className="page-header">
        <div>
          <h1 className="page-title">POS消费导入</h1>
          <div className="page-subtitle">接口已预留；当前阶段先用 CSV 导入消费订单，等授权参数确认后再启用接口同步。</div>
        </div>
        <Space>
          <Button icon={<DownloadOutlined />} onClick={downloadTemplate}>下载POS导入模板</Button>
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
            <Button icon={<UploadOutlined />}>上传消费 CSV</Button>
          </Upload>
          {importErrors.length > 0 && (
            <Button
	              onClick={() => {
	                downloadTextFile(buildImportErrorCsv(importErrors), `pos-import-errors-${Date.now()}.csv`, 'text/csv;charset=utf-8');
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
        message="接口已预留，当前阶段使用CSV/手工录入，待客户授权参数确认后启用接口同步"
        style={{ marginBottom: 16 }}
      />
      <Card title="POS接口预留配置">
        <Descriptions bordered size="small" column={2}>
          <Descriptions.Item label="配置状态">{config?.configured ? '已配置' : '未配置'}</Descriptions.Item>
          <Descriptions.Item label="接入状态">{config?.configured ? '接口参数已配置' : '接口预留，待授权参数'}</Descriptions.Item>
          <Descriptions.Item label="同步频率">{config?.syncFrequency}</Descriptions.Item>
          <Descriptions.Item label="最近导入/同步">{formatDateTime(config?.lastSyncAt)}</Descriptions.Item>
          <Descriptions.Item label="授权状态">{config?.maskedCredential ? '已完成授权校验' : '待授权'}</Descriptions.Item>
        </Descriptions>
      </Card>
      <Tabs
        items={[
          { key: 'overview', label: '导入作战台', children: overview },
          { key: 'orders', label: '消费明细预览', children: <Table rowKey="id" columns={orderColumns} dataSource={orders} scroll={{ x: 1500 }} /> },
          {
            key: 'mapping',
            label: '字段映射',
            children: (
              <Table
                rowKey="id"
                dataSource={config?.fieldMappings || []}
                columns={[
                  { title: 'POS源字段', dataIndex: 'sourceField' },
                  { title: '系统字段', dataIndex: 'targetField' },
                  { title: '必填', dataIndex: 'required', render: (value) => (value ? <Tag color="red">必填</Tag> : <Tag>可选</Tag>) },
                  { title: '样例值', dataIndex: 'example' }
                ]}
              />
            )
          },
          {
            key: 'logs',
            label: '导入/同步日志',
            children: <Table rowKey="id" dataSource={logs} columns={[
              { title: '开始时间', dataIndex: 'startedAt', render: formatDateTime },
              { title: '状态', dataIndex: 'status' },
              { title: '成功', dataIndex: 'successCount' },
              { title: '失败', dataIndex: 'failedCount' },
              { title: '错误日志', dataIndex: 'errorMessage' }
            ]} />
          }
        ]}
      />
    </div>
  );
}
