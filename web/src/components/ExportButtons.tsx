import { toQuery } from '@ims/shared'
import { useMutation } from '@tanstack/react-query'
import { Download, FileSpreadsheet, FileText, FileType } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { api, errorMessage } from '@/lib/api'

type Query = Record<string, string | number | boolean | null | undefined>

/** Saves a downloaded file under the name the server chose (or the fallback). */
function save(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = fileName
  document.body.append(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

function useDownload() {
  return useMutation({
    mutationFn: async ({ path, fallback }: { path: string; fallback: string }) => {
      const file = await api.getFile(path)
      save(file.blob, file.fileName ?? fallback)
    },
  })
}

/**
 * Export / Full export for a list (products, stock), always as Excel. Export gives what the screen shows — its
 * filters and its page; Full export gives every row the user may see, without filters.
 */
export function ListExportButtons({ path, query, name }: { path: string; query: Query; name: string }) {
  const download = useDownload()
  const busy = download.isPending ? download.variables?.path : undefined
  const pageUrl = `${path}${toQuery({ ...query, scope: 'page' })}`
  const allUrl = `${path}?scope=all`
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <Button
        variant="outline"
        disabled={download.isPending}
        title="Download this page, with the filters you set, as Excel"
        onClick={() => download.mutate({ path: pageUrl, fallback: `${name}.xlsx` })}
      >
        <Download aria-hidden /> {busy === pageUrl ? 'Exporting…' : 'Export'}
      </Button>
      <Button
        variant="outline"
        disabled={download.isPending}
        title="Download everything, without filters, as Excel"
        onClick={() => download.mutate({ path: allUrl, fallback: `${name}-full.xlsx` })}
      >
        <FileSpreadsheet aria-hidden /> {busy === allUrl ? 'Exporting…' : 'Full export'}
      </Button>
      {download.error && (
        <span role="alert" className="text-sm text-danger">
          {errorMessage(download.error)}
        </span>
      )}
    </span>
  )
}

const reportFormats = [
  { format: 'xlsx', label: 'Excel', icon: FileSpreadsheet },
  { format: 'docx', label: 'Word', icon: FileText },
  { format: 'pdf', label: 'PDF', icon: FileType },
] as const

/** Download the whole report (every row, with its filters) as Excel, Word or PDF. */
export function ReportExportButtons({ code, query, disabled }: { code: string; query: URLSearchParams; disabled?: boolean }) {
  const download = useDownload()
  const filters = new URLSearchParams(query)
  filters.delete('page')
  filters.delete('pageSize')
  return (
    <span className="inline-flex flex-wrap items-center gap-2" role="group" aria-label="Export report">
      {reportFormats.map(({ format, label, icon: Icon }) => {
        filters.set('format', format)
        const path = `/api/v1/reports/${code}/export?${filters.toString()}`
        const busy = download.isPending && download.variables?.path === path
        return (
          <Button
            key={format}
            variant="outline"
            disabled={disabled || download.isPending}
            title={`Download the whole report as ${label}`}
            onClick={() => download.mutate({ path, fallback: `${code}.${format}` })}
          >
            <Icon aria-hidden /> {busy ? 'Exporting…' : label}
          </Button>
        )
      })}
      {download.error && (
        <span role="alert" className="text-sm text-danger">
          {errorMessage(download.error)}
        </span>
      )}
    </span>
  )
}

/** One file download, such as the dashboard as PDF. */
export function DownloadButton({ path, fallback, label, title, disabled }: { path: string; fallback: string; label: string; title?: string; disabled?: boolean }) {
  const download = useDownload()
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <Button variant="outline" disabled={disabled || download.isPending} title={title} onClick={() => download.mutate({ path, fallback })}>
        <FileType aria-hidden /> {download.isPending ? 'Exporting…' : label}
      </Button>
      {download.error && (
        <span role="alert" className="text-sm text-danger">
          {errorMessage(download.error)}
        </span>
      )}
    </span>
  )
}
