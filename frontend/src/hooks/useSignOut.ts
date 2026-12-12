import { useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext.jsx';
import { useShop } from '../context/ShopContext.tsx';

// Signs out, shows the "signed out" notice and returns to the homepage.
export default function useSignOut() {
  const { logout } = useAuth();
  const { notify } = useShop();
  const navigate = useNavigate();

  return useCallback(async () => {
    await logout();
    notify('See you soon! Your wishlist is saved in your account, and your cart on this device.', {
      title: 'Signed out successfully',
      variant: 'info',
    });
    navigate('/', { replace: true });
  }, [logout, notify, navigate]);
}
