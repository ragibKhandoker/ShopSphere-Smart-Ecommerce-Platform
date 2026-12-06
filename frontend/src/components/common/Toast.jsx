import { CheckCircle2 } from 'lucide-react';
import { useShop } from '../../context/ShopContext.jsx';

export default function Toast() {
  const { toast } = useShop();
  if (!toast) return null;
  return (
    <div className="toast" role="status" key={toast.key}>
      <CheckCircle2 size={18} />
      <span>{toast.message}</span>
    </div>
  );
}
