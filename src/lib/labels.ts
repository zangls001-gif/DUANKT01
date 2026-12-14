import type { CustomLabels } from '../types/hub';

export const DEFAULT_CUSTOM_LABELS: CustomLabels = {
  appTitle: 'Kho Tri Thức',
  dashboardTitle: 'Tổng quan',
  dashboardHeroTitle: 'Không gian ghi chú cá nhân',
  notesAllTitle: 'Tất cả ghi chú',
  notesPinnedTitle: 'Đã ghim',
  notesFavoriteTitle: 'Yêu thích',
  notesArchivedTitle: 'Lưu trữ',
  notesTrashedTitle: 'Thùng rác',
  libraryTitle: 'Thư viện tài liệu',
  assistantTitle: 'Trợ lý AI',
  noteAiToolsTitle: 'Công cụ ghi chú AI',
  noteAiToolsButton: 'Công cụ ghi chú AI',
  settingsTitle: 'Cài đặt',
  categoriesTitle: 'Danh mục',
};

export const CUSTOM_LABEL_FIELDS: Array<{ key: keyof CustomLabels; description: string }> = [
  { key: 'appTitle', description: 'Tên ứng dụng ở thanh bên' },
  { key: 'dashboardHeroTitle', description: 'Tiêu đề chính trang Tổng quan' },
  { key: 'dashboardTitle', description: 'Mục Tổng quan' },
  { key: 'notesAllTitle', description: 'Mục Tất cả ghi chú' },
  { key: 'notesFavoriteTitle', description: 'Mục Yêu thích' },
  { key: 'notesArchivedTitle', description: 'Mục Lưu trữ' },
  { key: 'notesTrashedTitle', description: 'Mục Thùng rác' },
  { key: 'libraryTitle', description: 'Mục Thư viện tài liệu' },
  { key: 'assistantTitle', description: 'Mục Trợ lý AI' },
  { key: 'noteAiToolsTitle', description: 'Tiêu đề & nút Công cụ Ghi chú AI' },
  {
    key: 'noteAiToolsButton',
    description: 'Nút mở nhanh Công cụ Ghi chú AI ở trang Tổng quan',
  },
  { key: 'settingsTitle', description: 'Mục Cài đặt' },
  { key: 'categoriesTitle', description: 'Nhãn nhóm Danh mục ở thanh bên' },
];

export function resolveLabels(customLabels?: Partial<CustomLabels>): CustomLabels {
  return {
    ...DEFAULT_CUSTOM_LABELS,
    ...(customLabels ?? {}),
  };
}
