import { BellOutlined, CarOutlined, SearchOutlined, UserOutlined } from '@ant-design/icons';
import { Button, Card, Descriptions, Empty, Input, List, Space, Tag, Typography, message } from 'antd';
import { useEffect, useState } from 'react';
import CustomerValueTags from '../../components/CustomerValueTags';
import { followNodeService } from '../../services/followNodeService';
import { listCustomersForLookup, listTasksForLookup } from '../../services/lookupService';
import { membershipService } from '../../services/membershipService';
import { receptionService } from '../../services/receptionService';
import { storeService } from '../../services/storeService';
import { userService } from '../../services/userService';
import { Customer, FollowNode, FollowTask, Membership, Store, User } from '../../types';
import { formatDateTime } from '../../utils/date';
import { maskPhone } from '../../utils/fieldAccess';
import { getMembershipDaysLeft } from '../../utils/membership';

export default function FrontDeskRecognition() {
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [tasks, setTasks] = useState<FollowTask[]>([]);
  const [memberships, setMemberships] = useState<Membership[]>([]);
  const [stores, setStores] = useState<Store[]>([]);
  const [users, setUsers] = useState<User[]>([]);
  const [followNodes, setFollowNodes] = useState<FollowNode[]>([]);
  const [keyword, setKeyword] = useState('');
  const [selected, setSelected] = useState<Customer | null>(null);
  const [, setRefreshKey] = useState(0);

  useEffect(() => {
    void Promise.all([
      listCustomersForLookup(),
      listTasksForLookup(),
      membershipService.getMemberships(),
      storeService.getStores(),
      userService.getUsers(),
      followNodeService.getFollowNodes()
    ]).then(([list, taskList, membershipList, storeList, userList, nodeList]) => {
      setCustomers(list);
      setTasks(taskList);
      setMemberships(membershipList);
      setStores(storeList);
      setUsers(userList);
      setFollowNodes(nodeList);
      setSelected(list[0] || null);
    });
  }, []);

  const result = customers.filter((customer) => !keyword || customer.name.includes(keyword) || customer.phone.includes(keyword)).slice(0, 12);
  const selectedTasks = selected ? tasks.filter((task) => task.customerId === selected.id && task.status !== '已完成') : [];
  const sales = selected ? users.find((user) => user.id === selected.salesId) : undefined;
  const membership = selected ? memberships.find((item) => item.customerId === selected.id) : undefined;
  const membershipDaysLeft = getMembershipDaysLeft(membership);
  const arrivalTask = selectedTasks.find((task) => task.source === '前台到店通知' && !['已完成', '已取消'].includes(task.status));

  const notifySales = async () => {
    if (!selected?.salesId) return;
    const result = await receptionService.notifySalesArrival(selected);
    setRefreshKey((value) => value + 1);
    message.success(result?.created ? '已通知专属销售，并生成到店确认任务' : '已有待确认到店任务，请等待销售处理');
  };

  return (
    <div className="page">
      <div className="page-header">
        <div>
          <h1 className="page-title">到店识别</h1>
          <div className="page-subtitle">接待提醒、忌口、座位、停车需求、专属销售。</div>
        </div>
      </div>
      <div className="two-column-grid">
        <Card title="搜索到店客户">
          <Input
            prefix={<SearchOutlined />}
            placeholder="输入姓名或手机号"
            value={keyword}
            onChange={(event) => setKeyword(event.target.value)}
            style={{ marginBottom: 12 }}
          />
          <List
            dataSource={result}
            renderItem={(customer) => (
              <List.Item onClick={() => setSelected(customer)} style={{ cursor: 'pointer' }}>
                <List.Item.Meta
                  avatar={<UserOutlined />}
                  title={<Space>{customer.name}<CustomerValueTags customer={customer} compact /></Space>}
                  description={`${stores.find((store) => store.id === customer.storeId)?.name} / ${maskPhone(customer.phone)}`}
                />
              </List.Item>
            )}
          />
        </Card>
        {selected ? (
          <Space direction="vertical" size={16}>
            <Card title={`${selected.name} 接待提醒`}>
              <Descriptions bordered size="small" column={1}>
                <Descriptions.Item label="客户价值/身份"><CustomerValueTags customer={selected} /></Descriptions.Item>
                <Descriptions.Item label="会员权益">
                  {membership ? <Tag color={membershipDaysLeft !== undefined && membershipDaysLeft <= 7 ? 'orange' : 'green'}>{membership.membershipName} / {membershipDaysLeft !== undefined ? `${membershipDaysLeft}天` : '-'}</Tag> : '暂无'}
                </Descriptions.Item>
                <Descriptions.Item label="专属销售">
                  {sales?.name || '未分配'}{' '}
                  <Button
                    size="small"
                    icon={<BellOutlined />}
                    disabled={!selected.salesId || Boolean(arrivalTask)}
                    onClick={notifySales}
                  >
                    {arrivalTask ? '已通知待确认' : '通知销售'}
                  </Button>
                </Descriptions.Item>
                <Descriptions.Item label="常点菜品">{selected.preference.favoriteDishes.map((item) => <Tag key={item}>{item}</Tag>)}</Descriptions.Item>
                <Descriptions.Item label="口味偏好">{selected.preference.taste.join('、')}</Descriptions.Item>
                <Descriptions.Item label="忌口/过敏">{selected.preference.allergies.concat(selected.preference.avoidFood).join('、') || '无'}</Descriptions.Item>
                <Descriptions.Item label="座位偏好">{selected.preference.seatPreference}</Descriptions.Item>
                <Descriptions.Item label="停车需求"><CarOutlined /> {selected.preference.parkingNeed || '无特殊需求'}</Descriptions.Item>
                <Descriptions.Item label="同行人">{selected.preference.companions.join('、')}</Descriptions.Item>
                <Descriptions.Item label="重要备注">{selected.profile.importantRemark || selected.profile.appearanceNote || '无'}</Descriptions.Item>
              </Descriptions>
            </Card>
            <Card title="未完成服务提醒">
              {selectedTasks.length ? selectedTasks.map((task) => (
                <Card key={task.id} size="small" style={{ marginBottom: 8 }}>
                  <Space direction="vertical">
                    <Typography.Text strong>{followNodes.find((node) => node.id === task.nodeId)?.name}</Typography.Text>
                    <span>{formatDateTime(task.dueAt)} / {task.status}</span>
                  </Space>
                </Card>
              )) : <Empty description="暂无未完成提醒" />}
            </Card>
          </Space>
        ) : (
          <Empty description="请选择客户" />
        )}
      </div>
    </div>
  );
}
