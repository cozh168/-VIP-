import {
  ApiOutlined,
  AuditOutlined,
  BarChartOutlined,
  BookOutlined,
  BranchesOutlined,
  BuildOutlined,
  CommentOutlined,
  CreditCardOutlined,
  CustomerServiceOutlined,
  DatabaseOutlined,
  ExperimentOutlined,
  FileSearchOutlined,
  HomeOutlined,
  MailOutlined,
  MessageOutlined,
  NodeIndexOutlined,
  ReadOutlined,
  RobotOutlined,
  ShopOutlined,
  TeamOutlined,
  TrophyOutlined,
  UsergroupAddOutlined,
  UserSwitchOutlined
} from '@ant-design/icons';
import { lazy } from 'react';
import { Role } from '../types';

const SalesWorkbench = lazy(() => import('../pages/SalesWorkbench'));
const VipCustomerPool = lazy(() => import('../pages/VipCustomerPool'));
const CustomerAssignmentCenter = lazy(() => import('../pages/CustomerAssignmentCenter'));
const CustomerDetail = lazy(() => import('../pages/CustomerDetail'));
const FollowTaskCenter = lazy(() => import('../pages/FollowTaskCenter'));
const ScriptTemplateCenter = lazy(() => import('../pages/ScriptTemplateCenter'));
const AiKnowledgeBase = lazy(() => import('../pages/AiKnowledgeBase'));
const AiSalesCoach = lazy(() => import('../pages/AiSalesCoach'));
const AiAssistantCenter = lazy(() => import('../pages/AiAssistantCenter'));
const CommunicationAnalysisCenter = lazy(() => import('../pages/CommunicationAnalysisCenter'));
const WecomCenter = lazy(() => import('../pages/WecomCenter'));
const TicNoteCenter = lazy(() => import('../pages/TicNoteCenter'));
const DataIntegrationCenter = lazy(() => import('../pages/DataIntegrationCenter'));
const MembershipPaymentCenter = lazy(() => import('../pages/MembershipPaymentCenter'));
const SmsCenter = lazy(() => import('../pages/SmsCenter'));
const PosSyncCenter = lazy(() => import('../pages/PosSyncCenter'));
const CrmSyncCenter = lazy(() => import('../pages/CrmSyncCenter'));
const SalesReport = lazy(() => import('../pages/SalesReport'));
const SalesKpiGrowthCenter = lazy(() => import('../pages/SalesKpiGrowthCenter'));
const FollowNodeConfig = lazy(() => import('../pages/FollowNodeConfig'));
const StoreUserManagement = lazy(() => import('../pages/StoreUserManagement'));
const FrontDeskRecognition = lazy(() => import('../pages/FrontDeskRecognition'));
const SystemConfig = lazy(() => import('../pages/SystemConfig'));
const AuditCenter = lazy(() => import('../pages/AuditCenter'));

export interface AppRoute {
  path: string;
  label: string;
  icon: React.ReactNode;
  element: React.ReactNode;
  roles?: Role[];
  hidden?: boolean;
}

const allRoles: Role[] = ['boss', 'admin', 'store_manager', 'sales', 'finance', 'frontdesk', 'system_admin'];
const opsRoles: Role[] = ['boss', 'admin', 'store_manager', 'sales', 'system_admin'];
const managerRoles: Role[] = ['boss', 'admin', 'store_manager', 'system_admin'];
const configRoles: Role[] = ['boss', 'admin', 'system_admin'];
const coachRoles: Role[] = ['boss', 'admin', 'store_manager', 'system_admin'];

export const routeConfig: AppRoute[] = [
  { path: '/workbench', label: '今日工作台', icon: <HomeOutlined />, element: <SalesWorkbench />, roles: allRoles },
  { path: '/vip-customers', label: 'VIP客户池', icon: <UsergroupAddOutlined />, element: <VipCustomerPool />, roles: ['boss', 'admin', 'store_manager', 'sales', 'system_admin'] },
  { path: '/assignments', label: '客户分配', icon: <UserSwitchOutlined />, element: <CustomerAssignmentCenter />, roles: managerRoles },
  { path: '/customers/:id', label: '客户详情', icon: <CustomerServiceOutlined />, element: <CustomerDetail />, roles: ['boss', 'admin', 'store_manager', 'sales', 'system_admin'], hidden: true },
  { path: '/tasks', label: '任务总账', icon: <AuditOutlined />, element: <FollowTaskCenter />, roles: opsRoles },
  { path: '/communications', label: '客户沟通证据链', icon: <CommentOutlined />, element: <CommunicationAnalysisCenter />, roles: ['boss', 'admin', 'store_manager', 'system_admin'] },
  { path: '/ai-assistant', label: 'AI助手', icon: <RobotOutlined />, element: <AiAssistantCenter />, roles: allRoles, hidden: true },
  { path: '/ai-coach', label: 'AI销售教练', icon: <ExperimentOutlined />, element: <AiSalesCoach />, roles: coachRoles },
  { path: '/sales-kpi', label: '销售KPI', icon: <TrophyOutlined />, element: <SalesKpiGrowthCenter />, roles: opsRoles },
  { path: '/templates', label: '话术模板', icon: <MessageOutlined />, element: <ScriptTemplateCenter />, roles: managerRoles },
  { path: '/knowledge', label: 'AI知识库', icon: <BookOutlined />, element: <AiKnowledgeBase />, roles: managerRoles },
  { path: '/wecom', label: '企微明细', icon: <BranchesOutlined />, element: <WecomCenter />, roles: ['boss', 'admin', 'store_manager', 'system_admin'], hidden: true },
  { path: '/membership-payments', label: '会员续费', icon: <CreditCardOutlined />, element: <MembershipPaymentCenter />, roles: ['boss', 'admin', 'store_manager', 'finance', 'system_admin'] },
  { path: '/sms', label: '短信触达', icon: <MailOutlined />, element: <SmsCenter />, roles: ['boss', 'admin', 'store_manager', 'system_admin'] },
  { path: '/ticnote', label: 'TicNote听记', icon: <ReadOutlined />, element: <TicNoteCenter />, roles: ['boss', 'admin', 'store_manager', 'system_admin'], hidden: true },
  { path: '/integrations', label: '接口总览', icon: <ApiOutlined />, element: <DataIntegrationCenter />, roles: configRoles },
  { path: '/pos-sync', label: 'POS消费导入', icon: <DatabaseOutlined />, element: <PosSyncCenter />, roles: ['boss', 'admin', 'finance', 'system_admin'] },
  { path: '/crm-sync', label: 'CRM会员导入', icon: <FileSearchOutlined />, element: <CrmSyncCenter />, roles: configRoles },
  { path: '/nodes', label: '节点配置', icon: <NodeIndexOutlined />, element: <FollowNodeConfig />, roles: configRoles },
  { path: '/reports', label: '报表中心', icon: <BarChartOutlined />, element: <SalesReport />, roles: ['boss', 'admin', 'store_manager', 'finance', 'system_admin'] },
  { path: '/stores-users', label: '门店人员', icon: <TeamOutlined />, element: <StoreUserManagement />, roles: configRoles },
  { path: '/frontdesk', label: '到店识别', icon: <ShopOutlined />, element: <FrontDeskRecognition />, roles: ['boss', 'admin', 'store_manager', 'frontdesk', 'system_admin'] },
  { path: '/audits', label: '审计中心', icon: <AuditOutlined />, element: <AuditCenter />, roles: configRoles },
  { path: '/system', label: '系统配置', icon: <BuildOutlined />, element: <SystemConfig />, roles: configRoles }
];
