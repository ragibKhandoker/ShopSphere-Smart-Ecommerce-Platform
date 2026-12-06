import { useShop } from '../../context/ShopContext.tsx';

export default function Toast() {
  const { toast } = useShop();
  if (!toast) return null;
  return (
    <div className="toast" role="status" key={toast.key}>
      <span>{toast.message}</span>
    </div>
  );
}
