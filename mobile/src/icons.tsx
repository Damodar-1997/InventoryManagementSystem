import ArrowLeftRight from 'lucide-react-native/icons/arrow-left-right'
import Banknote from 'lucide-react-native/icons/banknote'
import Archive from 'lucide-react-native/icons/archive'
import Building2 from 'lucide-react-native/icons/building-2'
import Camera from 'lucide-react-native/icons/camera'
import ChartColumn from 'lucide-react-native/icons/chart-column'
import Check from 'lucide-react-native/icons/check'
import CloudUpload from 'lucide-react-native/icons/cloud-upload'
import Image from 'lucide-react-native/icons/image'
import Languages from 'lucide-react-native/icons/languages'
import Layers from 'lucide-react-native/icons/layers'
import LayoutGrid from 'lucide-react-native/icons/layout-grid'
import Lock from 'lucide-react-native/icons/lock'
import LogOut from 'lucide-react-native/icons/log-out'
import Mail from 'lucide-react-native/icons/mail'
import Moon from 'lucide-react-native/icons/moon'
import Palette from 'lucide-react-native/icons/palette'
import RefreshCw from 'lucide-react-native/icons/refresh-cw'
import Server from 'lucide-react-native/icons/server'
import ShieldCheck from 'lucide-react-native/icons/shield-check'
import Store from 'lucide-react-native/icons/store'
import Trash2 from 'lucide-react-native/icons/trash-2'
import ChevronRight from 'lucide-react-native/icons/chevron-right'
import CircleAlert from 'lucide-react-native/icons/circle-alert'
import CircleCheck from 'lucide-react-native/icons/circle-check'
import CloudOff from 'lucide-react-native/icons/cloud-off'
import Clock from 'lucide-react-native/icons/clock'
import Copy from 'lucide-react-native/icons/copy'
import CreditCard from 'lucide-react-native/icons/credit-card'
import House from 'lucide-react-native/icons/house'
import Inbox from 'lucide-react-native/icons/inbox'
import IndianRupee from 'lucide-react-native/icons/indian-rupee'
import Info from 'lucide-react-native/icons/info'
import Menu from 'lucide-react-native/icons/menu'
import NotebookPen from 'lucide-react-native/icons/notebook-pen'
import Package from 'lucide-react-native/icons/package'
import PackagePlus from 'lucide-react-native/icons/package-plus'
import Plus from 'lucide-react-native/icons/plus'
import QrCode from 'lucide-react-native/icons/qr-code'
import ReceiptText from 'lucide-react-native/icons/receipt-text'
import ScanBarcode from 'lucide-react-native/icons/scan-barcode'
import Search from 'lucide-react-native/icons/search'
import Smartphone from 'lucide-react-native/icons/smartphone'
import Split from 'lucide-react-native/icons/split'
import TrendingDown from 'lucide-react-native/icons/trending-down'
import TrendingUp from 'lucide-react-native/icons/trending-up'
import Users from 'lucide-react-native/icons/users'
import Wallet from 'lucide-react-native/icons/wallet'
import X from 'lucide-react-native/icons/x'
import { colors } from './theme'

/**
 * The app's icons: Lucide (ISC), the same set as the website. Each icon is imported on its own (about 0.5 KB), so only
 * these go into the app, never the whole set. Add a name here before using it.
 */
const icons = {
  bill: IndianRupee,
  bills: ReceiptText,
  cash: Banknote,
  check: Check,
  chevron: ChevronRight,
  clock: Clock,
  copy: Copy,
  card: CreditCard,
  credit: NotebookPen,
  customers: Users,
  dues: Wallet,
  good: CircleCheck,
  empty: Inbox,
  info: Info,
  offline: CloudOff,
  phone: Smartphone,
  home: House,
  businesses: Building2,
  low: TrendingDown,
  more: Menu,
  out: CircleAlert,
  product: Plus,
  recordStock: PackagePlus,
  scan: ScanBarcode,
  search: Search,
  split: Split,
  stock: Package,
  transfer: ArrowLeftRight,
  up: TrendingUp,
  down: TrendingDown,
  upi: QrCode,
  close: X,
  // More (the light list of the More tab)
  backup: CloudUpload,
  camera: Camera,
  categories: LayoutGrid,
  gallery: Image,
  language: Languages,
  licence: ShieldCheck,
  lock: Lock,
  mail: Mail,
  moon: Moon,
  package: Archive,
  palette: Palette,
  plans: Layers,
  refresh: RefreshCw,
  reports: ChartColumn,
  server: Server,
  shop: Store,
  signOut: LogOut,
  trash: Trash2,
} as const

export type IconName = keyof typeof icons

/** One icon. Decorative by default (the label next to it is what screen readers say). */
export function Icon({ name, size = 22, color = colors.text, strokeWidth = 2 }: { name: IconName; size?: number; color?: string; strokeWidth?: number }) {
  const Shape = icons[name]
  return <Shape size={size} color={color} strokeWidth={strokeWidth} accessible={false} />
}
