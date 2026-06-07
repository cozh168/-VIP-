import { BellOutlined, LogoutOutlined, MenuFoldOutlined, MenuUnfoldOutlined, RobotOutlined } from '@ant-design/icons';
import { Avatar, Badge, Button, Dropdown, Layout, Menu, Select, Space, Tag, Typography } from 'antd';
import { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import { matchPath, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useAuthStore } from '../store/authStore';
import { routeConfig } from '../routes/routeConfig';
import { canAccessRoute } from '../utils/permissions';
import { getUsers } from '../services/userService';
import { Role, User } from '../types';
import './AdminLayout.less';

const { Header, Sider, Content } = Layout;
const AiAssistantDrawer = lazy(() => import('../components/AiAssistantDrawer'));

const menuGroups = [
  { key: 'today', label: '今日作战', paths: ['/workbench'] },
  { key: 'customers', label: '客户运营', paths: ['/vip-customers', '/assignments'] },
  { key: 'execution', label: '跟进执行', paths: ['/tasks', '/communications', '/membership-payments'] },
  { key: 'review', label: '经营复盘', paths: ['/sales-kpi', '/reports', '/ai-coach'] },
  { key: 'backend', label: '系统后台', paths: ['/templates', '/knowledge', '/nodes', '/integrations', '/pos-sync', '/crm-sync', '/sms', '/stores-users', '/frontdesk', '/audits', '/system'] }
];

const roleMenuLabels: Partial<Record<Role, Record<string, string>>> = {
  sales: {
    '/vip-customers': '我的客户',
    '/tasks': '我的任务',
    '/sales-kpi': '我的KPI'
  },
  store_manager: {
    '/vip-customers': '本店VIP客户',
    '/tasks': '本店任务总账',
    '/sales-kpi': '本店销售KPI'
  },
  finance: {
    '/membership-payments': '支付与续费',
    '/reports': '财务报表'
  },
  frontdesk: {
    '/frontdesk': '到店识别'
  }
};

const roleMenuHiddenPaths: Partial<Record<Role, string[]>> = {
  sales: ['/communications', '/membership-payments', '/reports', '/sms'],
  store_manager: ['/communications', '/membership-payments', '/templates', '/knowledge', '/nodes', '/sms', '/frontdesk'],
  boss: ['/templates', '/knowledge', '/nodes', '/sms', '/stores-users', '/frontdesk'],
  admin: ['/templates', '/knowledge', '/nodes', '/sms', '/stores-users', '/frontdesk'],
  finance: ['/tasks', '/communications', '/sms'],
  frontdesk: ['/vip-customers', '/tasks', '/communications', '/membership-payments', '/sales-kpi', '/reports', '/ai-coach', '/sms'],
  system_admin: ['/vip-customers', '/assignments', '/tasks', '/communications', '/membership-payments', '/sales-kpi', '/reports', '/ai-coach', '/frontdesk']
};

const findRouteByPathname = (pathname: string) =>
  routeConfig.find((route) => matchPath({ path: route.path, end: true }, pathname));

const getMenuLabel = (routePath: string, defaultLabel: string, role?: Role) =>
  (role && roleMenuLabels[role]?.[routePath]) || defaultLabel;

const getGroupLabel = (groupKey: string, defaultLabel: string, role?: Role) => {
  if (groupKey === 'backend' && role === 'frontdesk') return '门店接待';
  if (groupKey === 'backend' && role === 'finance') return '财务数据';
  return defaultLabel;
};

const shouldShowRouteInMenu = (routePath: string, role?: Role) => {
  if (!role) return false;
  return !roleMenuHiddenPaths[role]?.includes(routePath);
};

export default function AdminLayout() {
  const navigate = useNavigate();
  const location = useLocation();
  const [collapsed, setCollapsed] = useState(false);
  const [isNarrowScreen, setIsNarrowScreen] = useState(() =>
    typeof window !== 'undefined' ? window.matchMedia('(max-width: 720px)').matches : false
  );
  const [assistantOpen, setAssistantOpen] = useState(false);
  const [switchableUsers, setSwitchableUsers] = useState<User[]>([]);
  const currentUser = useAuthStore((state) => state.currentUser);
  const stores = useAuthStore((state) => state.stores);
  const currentStoreId = useAuthStore((state) => state.currentStoreId);
  const setCurrentStoreId = useAuthStore((state) => state.setCurrentStoreId);
  const switchUser = useAuthStore((state) => state.switchUser);
  const logout = useAuthStore((state) => state.logout);
  const canSwitchStore = Boolean(currentUser && ['boss', 'admin', 'finance', 'system_admin'].includes(currentUser.role));
  const canSwitchUser = Boolean(currentUser && ['boss', 'admin', 'system_admin'].includes(currentUser.role));

  useEffect(() => {
    if (!canSwitchUser) {
      setSwitchableUsers([]);
      return;
    }
    getUsers().then(setSwitchableUsers);
  }, [canSwitchUser]);

  useEffect(() => {
    const media = window.matchMedia('(max-width: 720px)');
    const handleChange = () => setIsNarrowScreen(media.matches);
    handleChange();
    media.addEventListener('change', handleChange);
    return () => media.removeEventListener('change', handleChange);
  }, []);

  const siderCollapsed = collapsed || isNarrowScreen;
  const storeOptions = canSwitchStore
    ? [
        { label: '全部门店', value: 'all' },
        ...stores.map((store) => ({ label: store.name, value: store.id }))
      ]
    : stores
        .filter((store) => store.id === currentUser?.storeId)
        .map((store) => ({ label: store.name, value: store.id }));

  const menuItems = useMemo(
    () => {
      const accessibleRoutes = routeConfig.filter((route) => !route.hidden && canAccessRoute(currentUser, route.roles) && shouldShowRouteInMenu(route.path, currentUser?.role));
      const groupedItems = menuGroups
        .map((group) => ({
          key: group.key,
          type: 'group' as const,
          label: getGroupLabel(group.key, group.label, currentUser?.role),
          children: group.paths
            .map((path) => accessibleRoutes.find((route) => route.path === path))
            .filter(Boolean)
            .map((route) => ({ key: route!.path, icon: route!.icon, label: getMenuLabel(route!.path, route!.label, currentUser?.role) }))
        }))
        .filter((group) => group.children.length > 0);
      return groupedItems;
    },
    [currentUser]
  );

  const selectedKey = useMemo(() => {
    const matched = findRouteByPathname(location.pathname);
    return matched?.hidden ? '/vip-customers' : matched?.path || '/workbench';
  }, [location.pathname]);
  const activeRoute = useMemo(() => findRouteByPathname(location.pathname), [location.pathname]);

  return (
    <Layout className="admin-layout">
      <Sider width={248} collapsedWidth={64} collapsed={siderCollapsed} trigger={null} className="admin-sider">
        <div className="brand">
          <div className="brand-mark">老友</div>
          {!siderCollapsed && (
            <div>
              <div className="brand-title">VIP客户作战</div>
              <div className="brand-subtitle">有人负责 · 有证据 · 有结果</div>
            </div>
          )}
        </div>
        <Menu
          theme="dark"
          mode="inline"
          selectedKeys={[selectedKey]}
          items={menuItems}
          onClick={(item) => {
            navigate(item.key);
          }}
        />
      </Sider>
      <Layout>
        <Header className="admin-header">
          <div className="header-left">
            <Button className="header-icon-button" type="text" icon={siderCollapsed ? <MenuUnfoldOutlined /> : <MenuFoldOutlined />} onClick={() => setCollapsed((value) => !value)} />
            <div className="header-title-block">
              <div className="header-title-line">
                <Typography.Text className="header-product">老友批萨 VIP作战系统</Typography.Text>
                <Tag className="header-module">{activeRoute?.hidden ? '客户详情' : getMenuLabel(activeRoute?.path || '', activeRoute?.label || '今日工作台', currentUser?.role)}</Tag>
              </div>
            </div>
          </div>
          <div className="header-actions">
            <Select
              className="header-select"
              value={currentStoreId || 'all'}
              onChange={(value) => setCurrentStoreId(value === 'all' ? undefined : value)}
              options={storeOptions}
              disabled={!canSwitchStore}
            />
            {canSwitchUser && (
              <Select
                className="header-select"
                value={currentUser?.id}
                onChange={(value) => {
                  const next = switchableUsers.find((user) => user.id === value);
                  if (next) void switchUser(next);
                }}
                options={switchableUsers.map((user) => ({ label: `${user.name} / ${user.roleName}`, value: user.id }))}
              />
            )}
            <Badge count={7} size="small">
              <Button className="header-icon-button" shape="circle" icon={<BellOutlined />} />
            </Badge>
            <Button className="assistant-button" icon={<RobotOutlined />} onClick={() => setAssistantOpen(true)}>
              AI助手
            </Button>
            <Dropdown
              menu={{
                items: [
                  { key: 'role', label: `当前角色：${currentUser?.roleName}`, disabled: true },
                  { type: 'divider' },
                  { key: 'logout', label: '退出登录', icon: <LogoutOutlined /> }
                ],
                onClick: async ({ key }) => {
                  if (key === 'logout') {
                    await logout();
                    navigate('/login', { replace: true });
                  }
                }
              }}
            >
              <Space className="user-chip">
                <Avatar size="small">{currentUser?.name.slice(0, 1)}</Avatar>
                <span className="header-user-name">{currentUser?.name}</span>
                <Tag className="header-role-tag">{currentUser?.roleName}</Tag>
              </Space>
            </Dropdown>
          </div>
        </Header>
        <Content className="admin-content">
          <Outlet />
        </Content>
        {assistantOpen && (
          <Suspense fallback={null}>
            <AiAssistantDrawer open={assistantOpen} onClose={() => setAssistantOpen(false)} />
          </Suspense>
        )}
      </Layout>
    </Layout>
  );
}
