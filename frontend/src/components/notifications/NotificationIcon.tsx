import {
  DatabaseBackup,
  MessageSquareText,
  MessageCircleQuestion,
  MessageSquareReply,
  Ban,
  BadgeCheck,
  Banknote,
  Boxes,
  CircleCheck,
  CircleX,
  ClipboardList,
  Cog,
  Flame,
  Gift,
  HelpCircle,
  Info,
  MailCheck,
  Megaphone,
  PackageCheck,
  PackageMinus,
  PackageOpen,
  PackageX,
  PencilLine,
  ShieldAlert,
  ShoppingBag,
  Star,
  Store,
  Trash2,
  TrendingDown,
  Truck,
  Undo2,
  UserPlus,
  UserRound,
  type LucideIcon,
} from 'lucide-react';
import type { NotificationType } from '../../types/notification.ts';

type Tone = 'primary' | 'success' | 'info' | 'warning' | 'danger';

const LOOKS: Record<NotificationType, [LucideIcon, Tone]> = {
  order_placed: [ShoppingBag, 'primary'],
  new_order: [ClipboardList, 'primary'],
  order_confirmed: [BadgeCheck, 'info'],
  order_processing: [Cog, 'info'],
  order_packed: [PackageOpen, 'info'],
  order_shipped: [Truck, 'primary'],
  order_out_for_delivery: [Truck, 'primary'],
  order_delivery_failed: [PackageX, 'warning'],
  order_delivered: [PackageCheck, 'success'],
  order_cancelled: [CircleX, 'danger'],
  cancel_requested: [HelpCircle, 'warning'],
  cancel_approved: [CircleCheck, 'success'],
  cancel_declined: [Ban, 'warning'],
  payment_received: [Banknote, 'success'],
  payment_refunded: [Undo2, 'success'],
  shop_approved: [Store, 'success'],
  shop_rejected: [Store, 'danger'],
  product_updated: [PencilLine, 'info'],
  product_on_sale: [BadgeCheck, 'success'],
  product_off_sale: [PackageMinus, 'warning'],
  product_deleted: [Trash2, 'danger'],
  low_stock: [Boxes, 'warning'],
  out_of_stock: [PackageX, 'danger'],
  back_in_stock: [PackageCheck, 'success'],
  price_drop: [TrendingDown, 'success'],
  saved_low_stock: [Flame, 'warning'],
  profile_updated: [UserRound, 'info'],
  email_verified: [MailCheck, 'success'],
  security_alert: [ShieldAlert, 'warning'],
  data_export: [DatabaseBackup, 'info'],
  welcome: [Gift, 'primary'],
  new_review: [Star, 'warning'],
  new_follower: [UserPlus, 'primary'],
  new_message: [MessageSquareText, 'primary'],
  new_question: [MessageCircleQuestion, 'primary'],
  question_answered: [MessageSquareReply, 'success'],
  promotion: [Megaphone, 'primary'],
  system_update: [Info, 'info'],
};

export default function NotificationIcon({ type, size = 19 }: { type: NotificationType; size?: number }) {
  const [Icon, tone] = LOOKS[type] ?? [ShoppingBag, 'primary'];
  return (
    <span className={`ntf-icon ntf-icon--${tone}`} aria-hidden="true">
      <Icon size={size} />
    </span>
  );
}
