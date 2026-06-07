import { Button, Card, Result, Typography } from 'antd';
import { ApiRequestError } from '../../services/apiClient';

interface PageErrorStateProps {
  error: unknown;
  onRetry?: () => void;
}

function buildErrorCopy(error: unknown) {
  if (error instanceof ApiRequestError) {
    if (error.errorCode === 'UNAUTHORIZED') {
      return {
        status: '403' as const,
        title: '登录已失效',
        subTitle: '请重新登录后继续使用系统。'
      };
    }
    if (error.errorCode === 'FORBIDDEN') {
      return {
        status: '403' as const,
        title: '当前角色无权查看',
        subTitle: error.message || '该数据不在当前账号的数据范围内。'
      };
    }
    if (error.errorCode === 'VALIDATION_ERROR') {
      return {
        status: 'warning' as const,
        title: '请求参数需要调整',
        subTitle: error.message || '请检查筛选条件或业务对象是否有效。'
      };
    }
    return {
      status: '500' as const,
      title: '接口处理失败',
      subTitle: error.message || '后端接口返回异常，请稍后重试。'
    };
  }
  return {
    status: '500' as const,
    title: '页面加载失败',
    subTitle: error instanceof Error ? error.message : '请稍后重试。'
  };
}

export default function PageErrorState({ error, onRetry }: PageErrorStateProps) {
  const copy = buildErrorCopy(error);
  const traceId = error instanceof ApiRequestError ? error.traceId : undefined;

  return (
    <Card>
      <Result
        status={copy.status}
        title={copy.title}
        subTitle={copy.subTitle}
        extra={onRetry ? <Button type="primary" onClick={onRetry}>重新加载</Button> : undefined}
      />
      {traceId && (
        <Typography.Paragraph type="secondary" style={{ textAlign: 'center', marginTop: -16 }}>
          TraceId：{traceId}
        </Typography.Paragraph>
      )}
    </Card>
  );
}
