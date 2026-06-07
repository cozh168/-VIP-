import { Alert, Button, Card, Input, Select, Space, Typography } from 'antd';
import { useEffect, useMemo, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { Role } from '../../types';
import { useAuthStore } from '../../store/authStore';
import { maskPhone } from '../../utils/fieldAccess';
import { getUsers } from '../../services/userService';
import './Login.less';

const roleOrder: Role[] = ['boss', 'store_manager', 'sales', 'finance', 'frontdesk', 'system_admin'];

export default function Login() {
  const navigate = useNavigate();
  const location = useLocation();
  const loginByRole = useAuthStore((state) => state.loginByRole);
  const [role, setRole] = useState<Role>('sales');
  const [allUsers, setAllUsers] = useState<Array<Awaited<ReturnType<typeof getUsers>>[number]>>([]);
  const roleUsers = useMemo(() => allUsers.filter((user) => user.role === role), [allUsers, role]);
  const [userId, setUserId] = useState<string | undefined>();
  const [password, setPassword] = useState('');
  const [loggingIn, setLoggingIn] = useState(false);
  const [loginError, setLoginError] = useState('');
  const productionMode = import.meta.env.VITE_APP_MODE === 'production';

  useEffect(() => {
    getUsers().then((list) => {
      setAllUsers(list);
      const defaultUser = list.find((user) => user.role === role);
      setUserId((current) => current || defaultUser?.id);
    });
  }, []);

  const handleRoleChange = (value: Role) => {
    setRole(value);
    setUserId(allUsers.find((user) => user.role === value)?.id);
  };

  const handleLogin = async () => {
    setLoginError('');
    if (productionMode && !password.trim()) {
      setLoginError('正式模式必须输入员工登录密码');
      return;
    }
    if (productionMode && !userId) {
      setLoginError('请选择要登录的员工账号');
      return;
    }
    setLoggingIn(true);
    try {
      const selected = (productionMode ? allUsers : roleUsers).find((user) => user.id === userId);
      const loginRole = productionMode ? selected?.role || role : role;
      const user = await loginByRole(loginRole, userId, password || undefined);
      if (user.mustChangePassword) {
        navigate('/change-password', { replace: true });
        return;
      }
      const target = (location.state as { from?: string } | null)?.from;
      navigate(target || '/workbench', { replace: true });
    } catch (error) {
      setLoginError(error instanceof Error ? error.message : '登录失败');
    } finally {
      setLoggingIn(false);
    }
  };

  return (
    <div className="login-page">
      <Card className="login-card">
        <Space direction="vertical" size={18} style={{ width: '100%' }}>
          <div className="login-head">
            <div className="login-brand-row">
              <div className="login-brand-mark">老友</div>
              <div>
                <Typography.Title level={2} className="login-title">
                  VIP客户运营作战系统
                </Typography.Title>
                <Typography.Text type="secondary">让VIP客户有人负责、有人跟进、有证据、有结果</Typography.Text>
              </div>
            </div>
            <div className="login-badges">
              {['客户入池', '专属销售', '跟进证据', 'AI教练', '经营复盘'].map((item) => (
                <span key={item}>{item}</span>
              ))}
            </div>
          </div>
          <Space direction="vertical" size={10} style={{ width: '100%' }}>
            <Typography.Text strong>{productionMode ? '选择员工账号' : '选择登录身份'}</Typography.Text>
            {!productionMode && (
              <Select
                value={role}
                onChange={handleRoleChange}
                options={roleOrder.map((item) => ({ label: allUsers.find((user) => user.role === item)?.roleName || item, value: item }))}
                style={{ width: '100%' }}
              />
            )}
            <Select
              value={userId}
              onChange={setUserId}
              placeholder={productionMode ? '请选择员工' : undefined}
              options={(productionMode ? allUsers : roleUsers).map((user) => ({
                label: `${user.name} / ${maskPhone(user.phone)}${productionMode ? ` / ${user.roleName}` : ''}`,
                value: user.id
              }))}
              style={{ width: '100%' }}
            />
            <Input.Password
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              placeholder={productionMode ? '请输入员工登录密码' : '演示模式可不填，生产模式必填'}
              autoComplete="current-password"
            />
            {loginError ? <Alert type="error" showIcon message={loginError} /> : null}
            {productionMode ? (
              <Alert type="info" showIcon message="正式模式：请选择员工账号并输入密码登录。演示免密登录仅用于 VITE_APP_MODE=demo。" />
            ) : null}
          </Space>
          <Button type="primary" size="large" block loading={loggingIn} onClick={handleLogin}>
            进入系统
          </Button>
        </Space>
      </Card>
    </div>
  );
}
