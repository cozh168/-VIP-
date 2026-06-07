import { Button, Card, Input, Modal, Progress, Select, Space, Switch, Table, Tabs, Tag, message } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { useEffect, useMemo, useState } from 'react';
import { getStores } from '../../services/storeService';
import { getUsers, resetUserPassword, updateUser } from '../../services/userService';
import { Store, User } from '../../types';
import './StoreUserManagement.less';

export default function StoreUserManagement() {
  const [stores, setStores] = useState<Store[]>([]);
  const [users, setUsers] = useState<User[]>([]);
  const [messageApi, contextHolder] = message.useMessage();
  const [resetTarget, setResetTarget] = useState<User | null>(null);
  const [newPassword, setNewPassword] = useState('');
  const [mustChangePassword, setMustChangePassword] = useState(true);

  const load = async () => {
    const [storeList, userList] = await Promise.all([getStores(), getUsers()]);
    setStores(storeList);
    setUsers(userList);
  };

  useEffect(() => {
    void load();
  }, []);

  const activeUsers = users.filter((user) => user.status === '在职');
  const salesUsers = users.filter((user) => user.role === 'sales');
  const activeSalesUsers = salesUsers.filter((user) => user.status === '在职');
  const unboundUsers = users.filter((user) => !user.storeId && !['boss', 'admin', 'system_admin'].includes(user.role));
  const storeBindRate = stores.length ? Math.round((stores.filter((store) => store.managerId).length / stores.length) * 100) : 0;

  const roleStats = useMemo(() => {
    return users.reduce<Array<{ roleName: string; count: number }>>((list, user) => {
      const target = list.find((item) => item.roleName === user.roleName);
      if (target) {
        target.count += 1;
      } else {
        list.push({ roleName: user.roleName, count: 1 });
      }
      return list;
    }, []);
  }, [users]);

  const storeStats = stores.map((store) => {
    const storeUsers = users.filter((user) => user.storeId === store.id);
    const storeSales = storeUsers.filter((user) => user.role === 'sales');
    return {
      store,
      manager: users.find((user) => user.id === store.managerId),
      users: storeUsers,
      sales: storeSales
    };
  });

  const userColumns: ColumnsType<User> = [
    { title: '姓名', dataIndex: 'name' },
    { title: '角色', dataIndex: 'roleName', render: (value) => <Tag color="blue">{value}</Tag> },
    { title: '手机号', dataIndex: 'phone' },
    {
      title: '所属门店',
      dataIndex: 'storeId',
      render: (value, record) => (
        <Select
          allowClear
          value={value}
          style={{ width: 220 }}
          options={stores.map((store) => ({ label: store.name, value: store.id }))}
          onChange={async (next) => {
            await updateUser(record.id, { storeId: next });
            await load();
          }}
        />
      )
    },
    { title: '状态', dataIndex: 'status', render: (value) => <Tag color={value === '在职' ? 'green' : 'default'}>{value}</Tag> },
    {
      title: '账号安全',
      render: (_, record) => (
        <Space size={6} wrap>
          {record.lockedUntil ? <Tag color="red">已锁定</Tag> : <Tag color="green">正常</Tag>}
          {record.mustChangePassword ? <Tag color="orange">需改密</Tag> : null}
          {(record.failedLoginCount || 0) > 0 ? <Tag color="red">失败{record.failedLoginCount}</Tag> : null}
        </Space>
      )
    },
    {
      title: '操作',
      render: (_, record) => (
        <Button
          size="small"
          onClick={() => {
            setResetTarget(record);
            setNewPassword('');
            setMustChangePassword(true);
          }}
        >
          重置密码
        </Button>
      )
    }
  ];

  const overview = (
    <div className="store-user-overview">
      <div className="org-metric-grid">
        <Card className="org-metric-card">
          <span>门店</span>
          <strong>{stores.length}</strong>
          <p>营业中 {stores.filter((store) => store.status === '营业中').length}</p>
        </Card>
        <Card className="org-metric-card">
          <span>在职员工</span>
          <strong>{activeUsers.length}</strong>
          <p>销售 {activeSalesUsers.length}</p>
        </Card>
        <Card className="org-metric-card">
          <span>店长绑定</span>
          <strong>{storeBindRate}%</strong>
          <Progress percent={storeBindRate} showInfo={false} size="small" />
        </Card>
        <Card className="org-metric-card warning">
          <span>待绑定人员</span>
          <strong>{unboundUsers.length}</strong>
          <p>需补齐门店归属</p>
        </Card>
      </div>

      <div className="store-card-grid">
        {storeStats.map(({ store, manager, users: storeUsers, sales }) => (
          <Card key={store.id} className="store-summary-card">
            <div className="store-card-head">
              <div>
                <strong>{store.name}</strong>
                <p>{store.city} · {store.status}</p>
              </div>
              <Tag color={store.status === '营业中' ? 'green' : 'default'}>{store.status}</Tag>
            </div>
            <div className="store-card-body">
              <div>
                <span>店长</span>
                <strong>{manager?.name || '未绑定'}</strong>
              </div>
              <div>
                <span>员工</span>
                <strong>{storeUsers.length}</strong>
              </div>
              <div>
                <span>销售</span>
                <strong>{sales.length}</strong>
              </div>
            </div>
            <div className="store-sales-line">
              {sales.length ? sales.map((user) => <Tag key={user.id}>{user.name}</Tag>) : <Tag color="orange">未绑定销售</Tag>}
            </div>
          </Card>
        ))}
      </div>

      <div className="org-side-grid">
        <Card title="角色分布">
          <div className="role-stat-list">
            {roleStats.map((item) => (
              <div key={item.roleName} className="role-stat-item">
                <span>{item.roleName}</span>
                <strong>{item.count}</strong>
              </div>
            ))}
          </div>
        </Card>
        <Card title="待处理绑定">
          <div className="unbound-user-list">
            {unboundUsers.length ? unboundUsers.map((user) => (
              <div key={user.id} className="unbound-user-item">
                <div>
                  <strong>{user.name}</strong>
                  <span>{user.roleName}</span>
                </div>
                <Select
                  size="small"
                  placeholder="选择门店"
                  style={{ width: 150 }}
                  options={stores.map((store) => ({ label: store.name, value: store.id }))}
                  onChange={async (next) => {
                    await updateUser(user.id, { storeId: next });
                    await load();
                  }}
                />
              </div>
            )) : <span className="muted">暂无待绑定人员</span>}
          </div>
        </Card>
      </div>
    </div>
  );

  return (
    <div className="page store-user-page">
      {contextHolder}
      <div className="page-header">
        <div>
          <h1 className="page-title">门店与人员管理</h1>
          <div className="page-subtitle">门店、员工、角色权限、销售绑定</div>
        </div>
      </div>
      <Tabs
        defaultActiveKey="overview"
        items={[
          { key: 'overview', label: '组织总览', children: overview },
          {
            key: 'users',
            label: '员工明细',
            children: (
              <Card title="员工与角色">
                <Table rowKey="id" columns={userColumns} dataSource={users} />
              </Card>
            )
          }
        ]}
      />
      <Modal
        title={`重置密码${resetTarget ? `：${resetTarget.name}` : ''}`}
        open={Boolean(resetTarget)}
        okText="确认重置"
        cancelText="取消"
        onCancel={() => setResetTarget(null)}
        onOk={async () => {
          if (!resetTarget) return;
          try {
            await resetUserPassword(resetTarget.id, newPassword, mustChangePassword);
            messageApi.success('密码已重置');
            setResetTarget(null);
            await load();
          } catch (error) {
            messageApi.error(error instanceof Error ? error.message : '密码重置失败');
          }
        }}
      >
        <Space direction="vertical" style={{ width: '100%' }} size={12}>
          <Input.Password
            value={newPassword}
            placeholder="至少10位，包含字母和数字"
            onChange={(event) => setNewPassword(event.target.value)}
          />
          <Space>
            <Switch checked={mustChangePassword} onChange={setMustChangePassword} />
            <span>下次登录后要求员工修改密码</span>
          </Space>
        </Space>
      </Modal>
    </div>
  );
}
