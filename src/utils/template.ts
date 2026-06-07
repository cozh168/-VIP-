export type TemplateContext = Record<string, string | number | undefined | null>;

export function replaceTemplateVariables(template: string, context: TemplateContext) {
  return template.replace(/\{([^{}]+)\}/g, (match, key: string) => {
    const value = context[key.trim()];
    return value === undefined || value === null || value === '' ? match : String(value);
  });
}
