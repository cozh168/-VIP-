import { Card, Typography } from 'antd';
import { replaceTemplateVariables, TemplateContext } from '../../utils/template';

interface TemplatePreviewProps {
  template: string;
  context: TemplateContext;
}

export default function TemplatePreview({ template, context }: TemplatePreviewProps) {
  return (
    <Card size="small" title="变量替换预览">
      <Typography.Paragraph style={{ whiteSpace: 'pre-wrap', marginBottom: 0 }}>
        {replaceTemplateVariables(template, context)}
      </Typography.Paragraph>
    </Card>
  );
}
