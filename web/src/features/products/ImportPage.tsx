import type { ImportResult } from '@ims/shared'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Download, FileCheck2, Upload } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router'
import { PageHeader } from '@/components/common'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { buttonVariants } from '@/components/ui/button-variants'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Checkbox, Field, Input } from '@/components/ui/form'
import { Table, TBody, TD, TH, THead, TR } from '@/components/ui/table'
import { api, errorMessage } from '@/lib/api'

const columns: [string, string][] = [
  ['sku', 'Product code. Empty: numbered automatically. Matches existing products when updating.'],
  ['name', 'Required for new products.'],
  ['brand', 'Optional, e.g. Samsung.'],
  ['model', 'Optional, e.g. Galaxy S24.'],
  ['description', ''],
  ['category', 'Created if it does not exist yet.'],
  ['subcategory', 'Inside the category; created if missing.'],
  ['unit', 'Required for new products: a unit code such as PCS, KG, BOX.'],
  ['purchase_price', 'Needs permission to see costs.'],
  ['selling_price', 'Required for new products.'],
  ['min_selling_price', ''],
  ['mrp', ''],
  ['price_includes_tax', 'yes or no (default yes).'],
  ['gst_rate', '0, 0.1, 0.25, 1.5, 3, 5, 12, 18, 28 or 40.'],
  ['hsn_code', '4, 6 or 8 digits.'],
  ['min_stock_level', ''],
  ['max_stock_level', ''],
  ['priority_order', 'Whole number. Smaller first in the product pictures; empty counts as 0.'],
  ['barcode', 'Adds a barcode (needs the barcode feature).'],
  ['status', 'active, inactive or archived.'],
]

const template =
  'sku,name,category,subcategory,unit,purchase_price,selling_price,mrp,gst_rate,hsn_code,barcode\r\n' +
  'RICE-5KG,Basmati Rice 5 kg,Grocery,Rice,PCS,400,520,550,5,1006,\r\n' +
  ',Toor Dal,Grocery,Pulses,KG,90,120,,5,0713,\r\n'

/** Excel opens UTF-8 CSV correctly only with a byte-order mark. */
function downloadTemplate() {
  const url = URL.createObjectURL(new Blob(['\uFEFF', template], { type: 'text/csv;charset=utf-8' }))
  const link = document.createElement('a')
  link.href = url
  link.download = 'products-template.csv'
  link.click()
  URL.revokeObjectURL(url)
}

/** Import products from a CSV file: check first, then save. Nothing is saved unless every row is valid. */
export function ImportPage() {
  const queryClient = useQueryClient()
  const [file, setFile] = useState<File | null>(null)
  const [updateExisting, setUpdateExisting] = useState(false)
  const [checked, setChecked] = useState<{ file: File; updateExisting: boolean } | null>(null)

  const run = useMutation({
    mutationFn: ({ dryRun }: { dryRun: boolean }) => {
      const form = new FormData()
      form.append('file', file!)
      return api.upload<ImportResult>('POST', `/api/v1/products/import?dryRun=${dryRun}&updateExisting=${updateExisting}`, form)
    },
    onSuccess: (result, { dryRun }) => {
      if (dryRun) setChecked(result.errors.length === 0 && file ? { file, updateExisting } : null)
      if (result.committed) {
        setChecked(null)
        void queryClient.invalidateQueries({ queryKey: ['products'] })
        void queryClient.invalidateQueries({ queryKey: ['categories'] })
      }
    },
  })
  const result = run.data
  // Saving is offered only for the exact file and option that passed the check.
  const readyToSave = !!checked && checked.file === file && checked.updateExisting === updateExisting && !result?.committed

  return (
    <div className="mx-auto max-w-4xl space-y-4">
      <PageHeader
        title="Import products"
        description={
          <Link to="/products" className="text-primary hover:underline">
            ← Back to products
          </Link>
        }
      />
      <Card>
        <CardHeader>
          <CardTitle>1. Prepare the file</CardTitle>
          <CardDescription>A CSV file (Excel: Save As → CSV UTF-8), up to 5,000 products and 5 MB. The first row names the columns.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <Button variant="outline" onClick={downloadTemplate}>
            <Download aria-hidden /> Download template
          </Button>
          <details className="text-sm">
            <summary className="cursor-pointer font-medium">Columns</summary>
            <dl className="mt-2 grid gap-x-4 gap-y-1 sm:grid-cols-[auto_1fr]">
              {columns.map(([name, note]) => (
                <div key={name} className="contents">
                  <dt className="font-mono text-xs">{name}</dt>
                  <dd className="text-muted-foreground">{note || '—'}</dd>
                </div>
              ))}
            </dl>
          </details>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>2. Check and import</CardTitle>
          <CardDescription>Checking saves nothing. If any row has a problem, fix the file and check again.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <Field label="CSV file">
            {(props) => (
              <Input
                {...props}
                type="file"
                accept=".csv,text/csv"
                onChange={(event) => {
                  setFile(event.target.files?.[0] ?? null)
                  run.reset()
                }}
              />
            )}
          </Field>
          <Checkbox
            label="Update products that already exist (matched by SKU). Columns missing from the file keep their current values."
            checked={updateExisting}
            onChange={(event) => setUpdateExisting(event.target.checked)}
          />
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" disabled={!file || run.isPending} onClick={() => run.mutate({ dryRun: true })}>
              <FileCheck2 aria-hidden /> {run.isPending && run.variables?.dryRun ? 'Checking…' : 'Check file'}
            </Button>
            <Button disabled={!readyToSave || run.isPending} onClick={() => run.mutate({ dryRun: false })}>
              <Upload aria-hidden /> {run.isPending && !run.variables?.dryRun ? 'Importing…' : 'Import'}
            </Button>
          </div>
          {run.error && <Alert variant="error">{errorMessage(run.error)}</Alert>}
          {result && <ImportReport result={result} />}
          {result?.committed && (
            <Link to="/products" className={buttonVariants({ variant: 'outline' })}>
              See the products
            </Link>
          )}
        </CardContent>
      </Card>
    </div>
  )
}

function ImportReport({ result }: { result: ImportResult }) {
  const summary = `${result.totalRows} rows: ${result.created} new, ${result.updated} updated, ${result.categoriesCreated} new categories.`
  if (result.committed) return <Alert variant="success">Imported. {summary}</Alert>
  if (result.errors.length === 0) return <Alert variant="success">The file is fine. {summary} Select Import to save.</Alert>
  return (
    <div className="space-y-2">
      <Alert variant="error">
        Nothing was saved: {result.errors.length >= 200 ? 'at least 200' : result.errors.length} {result.errors.length === 1 ? 'problem' : 'problems'} to fix.
      </Alert>
      <Table>
        <THead>
          <tr>
            <TH>Line</TH>
            <TH>Column</TH>
            <TH>Problem</TH>
          </tr>
        </THead>
        <TBody>
          {result.errors.map((error, index) => (
            <TR key={index}>
              <TD className="tabular-nums">{error.row}</TD>
              <TD className="font-mono text-xs">{error.column ?? '—'}</TD>
              <TD>{error.message}</TD>
            </TR>
          ))}
        </TBody>
      </Table>
    </div>
  )
}
