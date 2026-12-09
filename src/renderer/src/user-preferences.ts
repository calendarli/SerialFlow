import { useLayoutEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react'

/** 按设置的默认类型恢复 JSON，旧版本缺失字段沿用相应默认值。 */
function restore<T>(value: unknown, fallback: T): T {
  if (typeof fallback === 'number') return Number.isFinite(value) ? (value as T) : fallback
  if (fallback !== null && typeof fallback === 'object') {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return fallback
    return Object.fromEntries(
      Object.entries(fallback).map(([key, item]) => [
        key,
        restore((value as Record<string, unknown>)[key], item)
      ])
    ) as T
  }
  return typeof value === typeof fallback ? (value as T) : fallback
}

type Preference<T> = [T, Dispatch<SetStateAction<T>>]
type Decode<T> = (value: unknown, fallback: T) => T

/** 生成与窗口及面板各自作用域对应的存储键。 */
export function preferenceKey(key: string): string {
  return 'serialflow.preference.' + key
}

/** 在组件提交设置变更时写入本机；初次挂载保留已有记录。 */
export function usePreference<T>(
  key: string,
  fallback: T,
  decode: Decode<T> = restore
): Preference<T> {
  const storageKey = preferenceKey(key)
  const [value, setValue] = useState<T>(() => {
    try {
      const raw = localStorage.getItem(storageKey)
      return raw === null ? fallback : decode(JSON.parse(raw), fallback)
    } catch {
      return fallback
    }
  })
  const previous = useRef(value)
  useLayoutEffect(() => {
    if (Object.is(previous.current, value)) return
    try {
      localStorage.setItem(storageKey, JSON.stringify(value instanceof Set ? [...value] : value))
      previous.current = value
    } catch {
      // 存储不可用时仍允许在当前会话修改设置。
    }
  }, [storageKey, value])
  return [value, setValue]
}

/** 在允许范围内恢复整数参数。 */
export function useIntegerPreference(
  key: string,
  fallback: number,
  min: number,
  max: number
): Preference<number> {
  return usePreference(key, fallback, (value) =>
    typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max
      ? value
      : fallback
  )
}

/** 首次使用时允许默认目标，明确清空或选择的端口分别保存。 */
export function usePortPreference(key: string): Preference<string | null> {
  return usePreference<string | null>(key, null, (value) =>
    typeof value === 'string' ? value : null
  )
}

/** 只恢复界面当前支持的选项。 */
export function useChoice<const T extends string | number | null>(
  key: string,
  fallback: NoInfer<T>,
  choices: readonly T[]
): Preference<T> {
  return usePreference<T>(key, fallback, (value) =>
    choices.includes(value as T) ? (value as T) : fallback
  )
}

/** 保存展开或折叠的项目编号，过滤损坏的编号。 */
export function useCollapsed<T extends string | number>(
  key: string,
  example: T
): Preference<Set<T>> {
  return usePreference(
    key,
    new Set<T>(),
    (value) =>
      new Set(Array.isArray(value) ? value.filter((id) => typeof id === typeof example) : [])
  )
}
