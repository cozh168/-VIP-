import { DataMappingRule } from '../types';

export function mapPosFields(importData: Record<string, unknown>[], mappingRules: DataMappingRule[]) {
  return importData.map((row) => mapRow(row, mappingRules));
}

export function mapCrmFields(importData: Record<string, unknown>[], mappingRules: DataMappingRule[]) {
  return importData.map((row) => mapRow(row, mappingRules));
}

function mapRow(row: Record<string, unknown>, mappingRules: DataMappingRule[]) {
  return mappingRules.reduce<Record<string, unknown>>((result, rule) => {
    result[rule.targetField] = row[rule.sourceField];
    return result;
  }, {});
}
