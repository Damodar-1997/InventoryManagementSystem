import type { CategoryView, SaveCategoryRequest } from '@ims/shared'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Pencil, Plus } from 'lucide-react'
import { type FormEvent, useState } from 'react'
import { EmptyState, PageHeader, QueryState } from '@/components/common'
import { Alert } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { Field, Input, Select } from '@/components/ui/form'
import { Table, TBody, TD, TH, THead, TR } from '@/components/ui/table'
import { useCan } from '@/lib/access'
import { api, errorMessage } from '@/lib/api'
import { text } from '@/lib/formData'
import { ProductsNav } from './ProductsPage'
import { categoryTree, fieldErrors, useCategories } from './queries'

/** Two levels: categories and their subcategories (e.g. Grocery › Rice). */
export function CategoriesPage() {
  const { has } = useCan()
  const categories = useCategories()
  const queryClient = useQueryClient()
  const [editing, setEditing] = useState<CategoryView | 'new' | null>(null)
  const canManage = has('categories.manage')
  const toggle = useMutation({
    mutationFn: (category: CategoryView) => api.send<CategoryView>('POST', `/api/v1/categories/${category.id}/${category.isActive ? 'deactivate' : 'activate'}`),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['categories'] }),
  })

  return (
    <div className="mx-auto max-w-6xl space-y-4">
      <PageHeader
        title="Products"
        description="Group products into categories and subcategories for search, reports and the billing screen."
        actions={
          canManage && (
            <Button onClick={() => setEditing('new')}>
              <Plus aria-hidden /> Add category
            </Button>
          )
        }
      />
      <ProductsNav />
      {toggle.error && <Alert variant="error">{errorMessage(toggle.error)}</Alert>}
      <QueryState query={categories}>
        {(data) =>
          data.length === 0 ? (
            <EmptyState>No categories yet. Add one, or let a product import create them.</EmptyState>
          ) : (
            <Table>
              <THead>
                <tr>
                  <TH>Category</TH>
                  <TH className="text-right">Products</TH>
                  <TH>Status</TH>
                  {canManage && <TH className="text-right">Actions</TH>}
                </tr>
              </THead>
              <TBody>
                {categoryTree(data).map(({ category, depth }) => (
                  <TR key={category.id}>
                    <TD className={depth === 1 ? 'pl-8' : 'font-medium'}>
                      {depth === 1 && <span className="text-muted-foreground" aria-hidden>↳ </span>}
                      {category.name}
                    </TD>
                    <TD className="text-right tabular-nums">{category.productCount}</TD>
                    <TD>{category.isActive ? <Badge variant="success">Active</Badge> : <Badge>Inactive</Badge>}</TD>
                    {canManage && (
                      <TD className="text-right whitespace-nowrap">
                        <Button variant="ghost" size="sm" onClick={() => setEditing(category)} aria-label={`Edit ${category.name}`}>
                          <Pencil aria-hidden /> Edit
                        </Button>
                        <Button variant="ghost" size="sm" disabled={toggle.isPending} onClick={() => toggle.mutate(category)}>
                          {category.isActive ? 'Deactivate' : 'Activate'}
                        </Button>
                      </TD>
                    )}
                  </TR>
                ))}
              </TBody>
            </Table>
          )
        }
      </QueryState>
      {editing && <CategoryDialog category={editing === 'new' ? undefined : editing} categories={categories.data ?? []} onClose={() => setEditing(null)} />}
    </div>
  )
}

function CategoryDialog({ category, categories, onClose }: { category: CategoryView | undefined; categories: CategoryView[]; onClose: () => void }) {
  const queryClient = useQueryClient()
  const save = useMutation({
    mutationFn: (body: SaveCategoryRequest) =>
      category ? api.send<CategoryView>('PUT', `/api/v1/categories/${category.id}`, body) : api.send<CategoryView>('POST', '/api/v1/categories', body),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['categories'] })
      void queryClient.invalidateQueries({ queryKey: ['products', 'list'] })
      onClose()
    },
  })
  const errors = fieldErrors(save.error)
  const hasChildren = !!category && categories.some((c) => c.parentId === category.id)
  // Only active top-level categories can hold subcategories; a category with subcategories stays top-level.
  const parents = categories.filter((c) => !c.parentId && c.id !== category?.id && (c.isActive || c.id === category?.parentId))

  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    save.mutate({ name: text(form, 'name') ?? '', parentId: text(form, 'parentId') })
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title={category ? 'Edit category' : 'Add category'}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form="category-form" disabled={save.isPending}>
            {save.isPending ? 'Saving…' : 'Save'}
          </Button>
        </>
      }
    >
      <form id="category-form" onSubmit={onSubmit} className="space-y-4">
        {save.error && Object.keys(errors).length === 0 && <Alert variant="error">{errorMessage(save.error)}</Alert>}
        <Field label="Name" error={errors.name}>
          {(props) => <Input {...props} name="name" defaultValue={category?.name} required maxLength={100} />}
        </Field>
        <Field label="Inside" error={errors.parentId} hint={hasChildren ? 'It has subcategories, so it stays a top-level category.' : 'Choose a category to make this a subcategory.'}>
          {(props) => (
            <Select {...props} name="parentId" defaultValue={category?.parentId ?? ''} disabled={hasChildren}>
              <option value="">Nothing: a top-level category</option>
              {parents
                .sort((a, b) => a.name.localeCompare(b.name))
                .map((parent) => (
                  <option key={parent.id} value={parent.id}>
                    {parent.name}
                  </option>
                ))}
            </Select>
          )}
        </Field>
      </form>
    </Dialog>
  )
}
