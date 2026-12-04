/** Locale-owned copy of the __TITLE_EN__ page. TODO: translate the nav title in every dictionary. */
import type {} from '@deepseek-ai/dsh-client-ui-slots/client'

/** Dictionary namespace of the page. */
export const NS = '__NAME__'

/** Chinese dictionary and key source. */
export const zh = {
  'nav': '__TITLE_ZH__',
  'reload': '重新读取',
  'loading': '正在加载…',
  'failed': '读取状态失败：{detail}',
  'updated': '更新于 {time}',
}

/** Keys of the page dictionary. */
export type __PASCAL__Key = keyof typeof zh

/** en dictionary. */
export const en: Record<__PASCAL__Key, string> = {
  'nav': '__TITLE_EN__',
  'reload': 'Reload',
  'loading': 'Loading…',
  'failed': 'Could not read the state: {detail}',
  'updated': 'Updated {time}',
}

/** ja dictionary. */
export const ja: Record<__PASCAL__Key, string> = {
  'nav': '__TITLE_EN__',
  'reload': '再読み込み',
  'loading': '読み込み中…',
  'failed': '状態を読み取れませんでした：{detail}',
  'updated': '{time} に更新',
}

/** es dictionary. */
export const es: Record<__PASCAL__Key, string> = {
  'nav': '__TITLE_EN__',
  'reload': 'Recargar',
  'loading': 'Cargando…',
  'failed': 'No se pudo leer el estado: {detail}',
  'updated': 'Actualizado {time}',
}

/** fr dictionary. */
export const fr: Record<__PASCAL__Key, string> = {
  'nav': '__TITLE_EN__',
  'reload': 'Recharger',
  'loading': 'Chargement…',
  'failed': 'Impossible de lire l’état : {detail}',
  'updated': 'Mis à jour {time}',
}

/** de dictionary. */
export const de: Record<__PASCAL__Key, string> = {
  'nav': '__TITLE_EN__',
  'reload': 'Neu laden',
  'loading': 'Wird geladen…',
  'failed': 'Der Zustand konnte nicht gelesen werden: {detail}',
  'updated': 'Aktualisiert {time}',
}

/** ru dictionary. */
export const ru: Record<__PASCAL__Key, string> = {
  'nav': '__TITLE_EN__',
  'reload': 'Обновить',
  'loading': 'Загрузка…',
  'failed': 'Не удалось прочитать состояние: {detail}',
  'updated': 'Обновлено {time}',
}

/** pt dictionary. */
export const pt: Record<__PASCAL__Key, string> = {
  'nav': '__TITLE_EN__',
  'reload': 'Recarregar',
  'loading': 'A carregar…',
  'failed': 'Não foi possível ler o estado: {detail}',
  'updated': 'Atualizado {time}',
}

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface LocaleNamespaceMap {
    /** __TITLE_EN__ page copy. */
    '__NAME__': __PASCAL__Key
  }
}
