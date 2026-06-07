import { Suspense, useEffect } from 'react';
import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { Button, Result, Spin } from 'antd';
import AdminLayout from '../layouts/AdminLayout';
import ChangePassword from '../pages/ChangePassword';
import Login from '../pages/Login';
import { useAuthStore } from '../store/authStore';
import { canAccessRoute } from '../utils/permissions';
import { routeConfig } from './routeConfig';

function RequireAuth({ children }: { children: React.ReactNode }) {
  const currentUser = useAuthStore((state) => state.currentUser);
  const initialized = useAuthStore((state) => state.initialized);
  const init = useAuthStore((state) => state.init);
  const location = useLocation();

  useEffect(() => {
    if (!initialized) void init();
  }, [init, initialized]);

  if (!initialized) {
    return (
      <div className="full-screen-loading">
        <Spin />
      </div>
    );
  }

  if (!currentUser) return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  if (currentUser.mustChangePassword && location.pathname !== '/change-password') return <Navigate to="/change-password" replace />;
  return <>{children}</>;
}

function NoAccess() {
  return (
    <Result
      status="403"
      title="当前角色无权访问"
      subTitle="系统已按当前登录身份过滤菜单和数据范围。如需查看该页面，请切换到有权限的角色。"
      extra={<Button type="primary" href="/workbench">回到今日工作台</Button>}
    />
  );
}

export default function AppRoutes() {
  const currentUser = useAuthStore((state) => state.currentUser);

  return (
    <Suspense
      fallback={
        <div className="full-screen-loading">
          <Spin />
        </div>
      }
    >
      <Routes>
        <Route path="/login" element={<Login />} />
        <Route
          path="/change-password"
          element={
            <RequireAuth>
              <ChangePassword />
            </RequireAuth>
          }
        />
        <Route
          path="/"
          element={
            <RequireAuth>
              <AdminLayout />
            </RequireAuth>
          }
        >
          <Route index element={<Navigate to="/workbench" replace />} />
          {routeConfig.map((route) => (
            <Route
              key={route.path}
              path={route.path.replace(/^\//, '')}
              element={canAccessRoute(currentUser, route.roles) ? route.element : <NoAccess />}
            />
          ))}
        </Route>
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Suspense>
  );
}
