import { Alert, Button, Card, Input, Space, Typography } from 'antd';
import { useState } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import { useAuthStore } from '../../store/authStore';

export default function ChangePassword() {
  const navigate = useNavigate();
  const currentUser = useAuthStore((state) => state.currentUser);
  const changePassword = useAuthStore((state) => state.changePassword);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  if (!currentUser) return <Navigate to="/login" replace />;

  const submit = async () => {
    setError('');
    if (newPassword !== confirmPassword) {
      setError('两次输入的新密码不一致');
      return;
    }
    setSaving(true);
    try {
      await changePassword(currentPassword, newPassword);
      navigate('/workbench', { replace: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : '修改密码失败');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="login-page">
      <Card className="login-card">
        <Space direction="vertical" size={18} style={{ width: '100%' }}>
          <div>
            <Typography.Title level={3} style={{ marginBottom: 4 }}>修改登录密码</Typography.Title>
            <Typography.Text type="secondary">当前账号需要先更新密码后才能继续使用系统。</Typography.Text>
          </div>
          <Input.Password
            value={currentPassword}
            onChange={(event) => setCurrentPassword(event.target.value)}
            placeholder="当前密码"
            autoComplete="current-password"
          />
          <Input.Password
            value={newPassword}
            onChange={(event) => setNewPassword(event.target.value)}
            placeholder="新密码：至少10位，包含字母和数字"
            autoComplete="new-password"
          />
          <Input.Password
            value={confirmPassword}
            onChange={(event) => setConfirmPassword(event.target.value)}
            placeholder="再次输入新密码"
            autoComplete="new-password"
          />
          {error ? <Alert type="error" showIcon message={error} /> : null}
          <Button type="primary" block size="large" loading={saving} onClick={submit}>
            保存并进入系统
          </Button>
        </Space>
      </Card>
    </div>
  );
}
