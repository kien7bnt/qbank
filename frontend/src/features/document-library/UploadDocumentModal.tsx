import React, { useState, useRef } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Upload, X, Tag, Plus, Loader2 } from 'lucide-react';
import toast from 'react-hot-toast';
import { Modal } from '@/components/ui/Modal';
import { Button } from '@/components/ui/Button';
import { documentApi, getErrorMessage } from '@/services/api';
import {
  type QueuedUploadFile,
  formatFileSize,
  getFileIcon,
  mergeQueuedFiles,
} from '@/utils/essayAttachments';

interface UploadDocumentModalProps {
  open: boolean;
  onClose: () => void;
  defaultTopicTag?: string;
  onSuccess?: () => void;
}

export function UploadDocumentModal({ open, onClose, defaultTopicTag = '', onSuccess }: UploadDocumentModalProps) {
  const qc = useQueryClient();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [description, setDescription] = useState('');
  const [topicTag, setTopicTag] = useState(defaultTopicTag);
  const [queuedFiles, setQueuedFiles] = useState<QueuedUploadFile[]>([]);
  const [dragOver, setDragOver] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<{
    current: number;
    total: number;
    fileName: string;
  } | null>(null);

  React.useEffect(() => {
    if (open) {
      setTopicTag(defaultTopicTag);
    }
  }, [open, defaultTopicTag]);

  const uploadMutation = useMutation({
    mutationFn: async () => {
      if (queuedFiles.length === 0) throw new Error('Chưa chọn tệp tài liệu');

      const queue = [...queuedFiles];
      const succeededIndices = new Set<number>();
      let firstError: unknown = null;

      for (let i = 0; i < queue.length; i++) {
        const item = queue[i];
        setUploadProgress({
          current: i + 1,
          total: queue.length,
          fileName: item.title.trim() || item.file.name,
        });

        const formData = new FormData();
        formData.append('file', item.file);
        formData.append('title', item.title.trim() || item.file.name);
        if (description.trim()) formData.append('description', description.trim());
        if (topicTag.trim()) formData.append('topic_tag', topicTag.trim());

        try {
          await documentApi.upload(formData);
          succeededIndices.add(i);
        } catch (err) {
          if (!firstError) firstError = err;
          toast.error(`Lỗi tải "${item.file.name}": ${getErrorMessage(err)}`);
        }
      }

      setUploadProgress(null);

      if (succeededIndices.size === 0 && firstError) {
        throw firstError;
      }

      return {
        uploadedCount: succeededIndices.size,
        totalCount: queue.length,
        remaining: queue.filter((_, idx) => !succeededIndices.has(idx)),
      };
    },
    onSuccess: ({ uploadedCount, totalCount, remaining }) => {
      qc.invalidateQueries({ queryKey: ['documents'] });
      qc.invalidateQueries({ queryKey: ['document-topics'] });
      qc.invalidateQueries({ queryKey: ['my-documents-for-sessions'] });

      if (remaining.length === 0) {
        toast.success(
          uploadedCount === 1
            ? 'Đã tải tài liệu lên kho thành công!'
            : `Đã tải thành công ${uploadedCount} tài liệu lên kho!`
        );
        handleClose();
        onSuccess?.();
      } else {
        setQueuedFiles(remaining);
        toast.success(`Đã tải lên ${uploadedCount}/${totalCount} tệp. Vui lòng thử lại các tệp bị lỗi.`);
      }
    },
    onError: (err) => {
      setUploadProgress(null);
      toast.error(getErrorMessage(err));
    },
  });

  const handleFiles = (files: FileList | File[]) => {
    const { next, errors } = mergeQueuedFiles(queuedFiles, files, { stripExtFromTitle: true });
    errors.forEach((msg) => toast.error(msg));
    setQueuedFiles(next);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setDragOver(false);
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      handleFiles(e.dataTransfer.files);
    }
  };

  const handleClose = () => {
    setDescription('');
    setTopicTag(defaultTopicTag);
    setQueuedFiles([]);
    setDragOver(false);
    setUploadProgress(null);
    onClose();
  };

  return (
    <Modal
      open={open}
      onOpenChange={handleClose}
      title={
        <div className="flex items-center gap-2">
          <div className="p-1.5 bg-blue-100 text-blue-700 rounded-lg">
            <Upload className="h-5 w-5" />
          </div>
          <div>
            <div className="font-bold text-gray-900">Tải tài liệu lên kho</div>
            <p className="text-xs text-gray-500 font-normal">
              Hỗ trợ nhiều tệp & đa định dạng (PDF, Word, Excel, PPT, Ảnh, ZIP, TXT, Mã nguồn...) · ≤100MB/tệp
            </p>
          </div>
        </div>
      }
      size="lg"
      footer={
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 w-full sm:w-auto sm:justify-end">
          <Button
            size="sm"
            variant="secondary"
            onClick={handleClose}
            disabled={uploadMutation.isPending}
            className="flex-1 sm:flex-none"
          >
            Hủy
          </Button>
          <Button
            size="sm"
            loading={uploadMutation.isPending}
            onClick={() => uploadMutation.mutate()}
            disabled={queuedFiles.length === 0}
            className="bg-blue-600 hover:bg-blue-700 text-white flex-1 sm:flex-none"
          >
            <Upload className="h-4 w-4 mr-1.5" />
            {uploadProgress
              ? `Đang tải (${uploadProgress.current}/${uploadProgress.total})...`
              : queuedFiles.length > 1
              ? `Tải lên ${queuedFiles.length} tệp`
              : 'Tải lên'}
          </Button>
        </div>
      }
    >
      <div className="space-y-4">
        {/* Drop Zone */}
        <div
          className={`border-2 border-dashed rounded-xl text-center cursor-pointer transition-colors ${
            queuedFiles.length > 0 ? 'p-5' : 'p-8'
          } ${
            dragOver
              ? 'border-blue-500 bg-blue-50'
              : queuedFiles.length > 0
              ? 'border-blue-300 bg-blue-50/40 hover:bg-blue-50/70'
              : 'border-gray-300 hover:border-blue-400 hover:bg-gray-50'
          }`}
          onClick={() => fileInputRef.current?.click()}
          onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
          onDragLeave={() => setDragOver(false)}
          onDrop={handleDrop}
        >
          <div className="flex flex-col items-center gap-1.5">
            <div className={`p-2.5 rounded-full ${queuedFiles.length > 0 ? 'bg-blue-100 text-blue-600' : 'bg-gray-100 text-gray-400'}`}>
              {queuedFiles.length > 0 ? <Plus className="h-5 w-5" /> : <Upload className="h-6 w-6" />}
            </div>
            <p className="text-sm font-medium text-gray-700">
              {queuedFiles.length > 0
                ? 'Chọn thêm tệp khác hoặc kéo thả thêm nhiều tệp vào đây'
                : 'Kéo thả một hoặc nhiều tệp vào đây'}
            </p>
            <p className="text-xs text-gray-400">
              hoặc nhấn để chọn nhiều tệp cùng lúc từ máy tính (≤100MB/tệp)
            </p>
          </div>
        </div>
        <input
          ref={fileInputRef}
          type="file"
          multiple
          className="hidden"
          onChange={(e) => {
            if (e.target.files && e.target.files.length > 0) {
              handleFiles(e.target.files);
            }
            e.target.value = '';
          }}
        />

        {/* Selected Files Queue */}
        {queuedFiles.length > 0 && (
          <div className="space-y-2">
            <div className="flex items-center justify-between text-xs px-0.5">
              <span className="font-bold text-gray-700">
                Danh sách tệp đã chọn ({queuedFiles.length})
              </span>
              <button
                type="button"
                onClick={() => setQueuedFiles([])}
                disabled={uploadMutation.isPending}
                className="text-red-600 hover:underline font-medium cursor-pointer"
              >
                Xóa tất cả
              </button>
            </div>
            <div className="space-y-2 max-h-56 overflow-y-auto pr-1">
              {queuedFiles.map((item, idx) => (
                <div
                  key={`${item.file.name}-${item.file.size}-${item.file.lastModified}`}
                  className="flex items-center gap-2.5 p-2.5 rounded-xl border border-gray-200 bg-white shadow-2xs"
                >
                  <div className="shrink-0">{getFileIcon(item.file.type, item.file.name, 'h-5 w-5')}</div>
                  <div className="flex-1 min-w-0 space-y-1">
                    <input
                      type="text"
                      value={item.title}
                      onChange={(e) => {
                        const val = e.target.value;
                        setQueuedFiles((prev) =>
                          prev.map((p, i) => (i === idx ? { ...p, title: val } : p))
                        );
                      }}
                      placeholder="Tên tài liệu..."
                      className="w-full px-2.5 py-1 border border-gray-200 rounded-lg text-xs font-medium focus:outline-none focus:ring-1 focus:ring-blue-500 focus:border-blue-500"
                    />
                    <div className="flex items-center gap-2 text-[10px] text-gray-400 px-0.5">
                      <span className="truncate">{item.file.name}</span>
                      <span>•</span>
                      <span className="shrink-0">{formatFileSize(item.file.size)}</span>
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={uploadMutation.isPending}
                    onClick={() => setQueuedFiles((prev) => prev.filter((_, i) => i !== idx))}
                    className="p-1.5 text-gray-400 hover:text-red-500 hover:bg-red-50 rounded-lg transition-colors shrink-0 cursor-pointer"
                    title="Gỡ tệp này"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Topic Tag */}
        <div>
          <label className="block text-sm font-semibold text-gray-800 mb-1 flex items-center gap-1.5">
            <Tag className="h-3.5 w-3.5 text-gray-500" /> Chủ đề / Thư mục {queuedFiles.length > 1 ? '(áp dụng chung)' : ''}
          </label>
          <input
            type="text"
            value={topicTag}
            onChange={(e) => setTopicTag(e.target.value)}
            placeholder="Ví dụ: Toán 12, Lập trình di động, Vật lý..."
            className="w-full px-3.5 py-2.5 border border-gray-300 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
          />
        </div>

        {/* Description */}
        <div>
          <label className="block text-sm font-semibold text-gray-800 mb-1">Mô tả (tùy chọn)</label>
          <textarea
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Mô tả ngắn về nội dung tài liệu..."
            rows={2}
            className="w-full px-3.5 py-2.5 border border-gray-300 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 resize-none"
          />
        </div>

        {uploadProgress && (
          <div className="p-2.5 bg-blue-50 border border-blue-200 rounded-xl text-xs text-blue-800 flex items-center gap-2">
            <Loader2 className="h-4 w-4 animate-spin text-blue-600 shrink-0" />
            <span className="truncate">
              Đang tải ({uploadProgress.current}/{uploadProgress.total}): <strong>{uploadProgress.fileName}</strong>
            </span>
          </div>
        )}

        {/* Info note */}
        <div className="p-3 bg-blue-50 border border-blue-200 rounded-lg text-xs text-blue-800">
          <strong>Lưu ý:</strong> Hệ thống sẽ tự động đọc và trích xuất nội dung từ PDF, Word, PowerPoint (.pptx), Excel (.xlsx), Văn bản/Mã nguồn để AI có thể sinh câu hỏi từ đây.
        </div>
      </div>
    </Modal>
  );
}
