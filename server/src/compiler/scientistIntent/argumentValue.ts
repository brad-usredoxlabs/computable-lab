/** Shared, pure transport reader. Many-valued arguments retain the vocabulary's
 * declared params precedence; native forms must read the same value as compilation. */
export function declaredArgumentValue(fields:Record<string,unknown>,contract:{name:string;cardinality?:'one'|'many'}):unknown {
  const params=fields.params&&typeof fields.params==='object'&&!Array.isArray(fields.params)?fields.params as Record<string,unknown>:undefined;
  return contract.cardinality==='many'&&params?.[contract.name]!==undefined?params[contract.name]:fields[contract.name];
}
