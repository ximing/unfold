/** JSON 数据的深拷贝。模型里没有函数、日期或循环引用。 */
export function cloneData<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}
