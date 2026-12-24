import { lazy, useEffect } from 'react';
import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { monitoredRoutes } from './monitoring/sentry.ts';
import { rememberPage } from './utils/viewSource.ts';
import AdminRoute from './components/auth/AdminRoute.tsx';
import SellerRoute from './components/auth/SellerRoute.tsx';
import { GuestRoute, ProtectedRoute, ShopperRoute } from './components/auth/RouteGuards.jsx';
import RouteSeo from './components/common/RouteSeo.tsx';
import Layout from './components/layout/Layout.jsx';
import HomePage from './pages/HomePage.jsx';

// Navigations are timed by route (/product/:id) when error monitoring is on (docs/MONITORING.md).
const AppRoutes = monitoredRoutes(Routes);

// The home page ships in the main bundle; other pages download only when visited.
const ShopPage = lazy(() => import('./pages/ShopPage.tsx'));
const CategoryPage = lazy(() => import('./pages/CategoryPage.tsx'));
const BrandsPage = lazy(() => import('./pages/BrandsPage.tsx'));
const BrandPage = lazy(() => import('./pages/BrandPage.tsx'));
const CollectionPage = lazy(() => import('./pages/CollectionPage.tsx'));
const LoginPage = lazy(() => import('./pages/LoginPage.jsx'));
const RegisterPage = lazy(() => import('./pages/RegisterPage.tsx'));
const VerifyEmailPage = lazy(() => import('./pages/VerifyEmailPage.tsx'));
const TwoFactorPage = lazy(() => import('./pages/TwoFactorPage.tsx'));
const RestoreAccountPage = lazy(() => import('./pages/RestoreAccountPage.tsx'));
const AccountClosedPage = lazy(() => import('./pages/AccountClosedPage.tsx'));
const ForgotPasswordPage = lazy(() => import('./pages/ForgotPasswordPage.tsx'));
const StorePage = lazy(() => import('./pages/StorePage.tsx'));
const ProductPage = lazy(() => import('./pages/ProductPage.jsx'));
const AccountLayout = lazy(() => import('./pages/account/AccountLayout.tsx'));
const AccountOverview = lazy(() => import('./pages/account/AccountOverview.tsx'));
const MyCouponsPage = lazy(() => import('./pages/account/MyCouponsPage.tsx'));
const ReferFriendPage = lazy(() => import('./pages/account/ReferFriendPage.tsx'));
const MyQuestionsPage = lazy(() => import('./pages/account/MyQuestionsPage.tsx'));
const StockNotificationsPage = lazy(() => import('./pages/account/StockNotificationsPage.tsx'));
const NotificationSettingsPage = lazy(() => import('./pages/account/NotificationSettingsPage.tsx'));
const NotificationHistoryPage = lazy(() => import('./pages/NotificationHistoryPage.tsx'));
const MessagesPage = lazy(() => import('./pages/MessagesPage.tsx'));
const WishlistPage = lazy(() => import('./pages/WishlistPage.tsx'));
const AccountSecurity = lazy(() => import('./pages/account/AccountSecurity.tsx'));
const PrivacyDataPage = lazy(() => import('./pages/account/PrivacyDataPage.tsx'));
const ProfileForm = lazy(() => import('./components/account/ProfileForm.tsx'));
const AddressBook = lazy(() => import('./components/account/AddressBook.tsx'));
const MyCancellationsPage = lazy(() => import('./pages/orders/MyCancellationsPage.tsx'));
const MyOrdersPage = lazy(() => import('./pages/orders/MyOrdersPage.tsx'));
const OrderDetailsPage = lazy(() => import('./pages/orders/OrderDetailsPage.tsx'));
const CheckoutPage = lazy(() => import('./pages/CheckoutPage.tsx'));
const AdminCancellationsPage = lazy(() => import('./pages/admin/AdminCancellationsPage.tsx'));
const AdminOrdersPage = lazy(() => import('./pages/admin/AdminOrdersPage.tsx'));
const AdminDashboardPage = lazy(() => import('./pages/admin/AdminDashboardPage.tsx'));
const AdminProfilePage = lazy(() => import('./pages/admin/AdminProfilePage.tsx'));
const AdminSellersPage = lazy(() => import('./pages/admin/AdminSellersPage.tsx'));
const AdminProductsPage = lazy(() => import('./pages/admin/AdminProductsPage.tsx'));
const AdminProductFormPage = lazy(() => import('./pages/admin/AdminProductFormPage.tsx'));
const AdminCategoriesPage = lazy(() => import('./pages/admin/AdminCategoriesPage.tsx'));
const AdminCategoryFormPage = lazy(() => import('./pages/admin/AdminCategoryFormPage.tsx'));
const AdminBrandsPage = lazy(() => import('./pages/admin/AdminBrandsPage.tsx'));
const AdminBrandFormPage = lazy(() => import('./pages/admin/AdminBrandFormPage.tsx'));
const AdminCouponsPage = lazy(() => import('./pages/admin/AdminCouponsPage.tsx'));
const AdminPromoCodeFormPage = lazy(() => import('./pages/admin/AdminPromoCodeFormPage.tsx'));
const AdminPromoCodePage = lazy(() => import('./pages/admin/AdminPromoCodePage.tsx'));
const AdminReferralsPage = lazy(() => import('./pages/admin/AdminReferralsPage.tsx'));
const AdminMessagesPage = lazy(() => import('./pages/admin/AdminMessagesPage.tsx'));
const AdminMessageFormPage = lazy(() => import('./pages/admin/AdminMessageFormPage.tsx'));
const AdminMessageDetailsPage = lazy(() => import('./pages/admin/AdminMessageDetailsPage.tsx'));
const ReceivedMessagePage = lazy(() => import('./pages/account/ReceivedMessagePage.tsx'));
const AdminEmailsPage = lazy(() => import('./pages/admin/AdminEmailsPage.tsx'));
const AdminUsersPage = lazy(() => import('./pages/admin/AdminUsersPage.tsx'));
const AdminUserDetailsPage = lazy(() => import('./pages/admin/AdminUserDetailsPage.tsx'));
const SellerOverview = lazy(() => import('./pages/seller/SellerOverview.tsx'));
const SellerProducts = lazy(() => import('./pages/seller/SellerProducts.tsx'));
const SellerProductForm = lazy(() => import('./pages/seller/SellerProductForm.tsx'));
const SellerOrders = lazy(() => import('./pages/seller/SellerOrders.tsx'));
const SellerOrderDetails = lazy(() => import('./pages/seller/SellerOrderDetails.tsx'));
const SellerNotes = lazy(() => import('./pages/seller/SellerNotes.tsx'));
const SellerQuestions = lazy(() => import('./pages/seller/SellerQuestions.tsx'));
const SellerInventoryAlerts = lazy(() => import('./pages/seller/SellerInventoryAlerts.tsx'));
const SellerInventory = lazy(() => import('./pages/seller/SellerInventory.tsx'));
const SellerShop = lazy(() => import('./pages/seller/SellerShop.tsx'));
const SellerAnalytics = lazy(() => import('./pages/seller/SellerAnalytics.tsx'));
const SellerAdvancedAnalytics = lazy(() => import('./pages/seller/SellerAdvancedAnalytics.tsx'));
const SellerPerformanceAnalytics = lazy(() => import('./pages/seller/SellerPerformanceAnalytics.tsx'));
const SellerProductDiscovery = lazy(() => import('./pages/seller/SellerProductDiscovery.tsx'));
const AdminProductAnalyticsPage = lazy(() => import('./pages/admin/AdminProductAnalyticsPage.tsx'));
const HowItWorksPage = lazy(() => import('./pages/HowItWorksPage.tsx'));
const HelpCenterPage = lazy(() => import('./pages/HelpCenterPage.tsx'));
const HelpArticlePage = lazy(() => import('./pages/HelpArticlePage.tsx'));
const AdminHelpArticlesPage = lazy(() => import('./pages/admin/AdminHelpArticlesPage.tsx'));
const AdminHelpArticleFormPage = lazy(() => import('./pages/admin/AdminHelpArticleFormPage.tsx'));
const AdminAssistantAnalyticsPage = lazy(() => import('./pages/admin/AdminAssistantAnalyticsPage.tsx'));
const AdminSearchAnalyticsPage = lazy(() => import('./pages/admin/AdminSearchAnalyticsPage.tsx'));
const AdminAssistantEvaluationPage = lazy(() => import('./pages/admin/AdminAssistantEvaluationPage.tsx'));
const AdminListingModerationPage = lazy(() => import('./pages/admin/AdminListingModerationPage.tsx'));
const AdminPriceAnomalyPage = lazy(() => import('./pages/admin/AdminPriceAnomalyPage.tsx'));
const AdminFlaggedChatsPage = lazy(() => import('./pages/admin/AdminFlaggedChatsPage.tsx'));
const AdminFlaggedChatReviewPage = lazy(() => import('./pages/admin/AdminFlaggedChatReviewPage.tsx'));
const AdminCodRiskPage = lazy(() => import('./pages/admin/AdminCodRiskPage.tsx'));
const AdminModerationCenterPage = lazy(() => import('./pages/admin/AdminModerationCenterPage.tsx'));
const GuidePage = lazy(() => import('./pages/GuidePage.tsx'));
const CookiePolicyPage = lazy(() => import('./pages/CookiePolicyPage.tsx'));
const PrivacyPolicyPage = lazy(() => import('./pages/PrivacyPolicyPage.tsx'));
const AdminConsentPage = lazy(() => import('./pages/admin/AdminConsentPage.tsx'));
const AdminAccountDeletionsPage = lazy(() => import('./pages/admin/AdminAccountDeletionsPage.tsx'));
const AdminAuditLogsPage = lazy(() => import('./pages/admin/AdminAuditLogsPage.tsx'));
const AdminQuestionsPage = lazy(() => import('./pages/admin/AdminQuestionsPage.tsx'));
const AdminCampaignsPage = lazy(() => import('./pages/admin/AdminCampaignsPage.tsx'));
const AdminCampaignFormPage = lazy(() => import('./pages/admin/AdminCampaignFormPage.tsx'));
const AdminCampaignDetailsPage = lazy(() => import('./pages/admin/AdminCampaignDetailsPage.tsx'));
const CampaignsPage = lazy(() => import('./pages/CampaignsPage.tsx'));
const CampaignPage = lazy(() => import('./pages/CampaignPage.tsx'));
const AdminSecurityHeadersPage = lazy(() => import('./pages/admin/AdminSecurityHeadersPage.tsx'));
const AdminDatabaseMaintenancePage = lazy(() => import('./pages/admin/AdminDatabaseMaintenancePage.tsx'));
const LegalDocumentPage = lazy(() => import('./pages/LegalDocumentPage.tsx'));
const AboutPage = lazy(() => import('./pages/AboutPage.tsx'));
const ContactPage = lazy(() => import('./pages/ContactPage.tsx'));
const AdminLegalPagesPage = lazy(() => import('./pages/admin/AdminLegalPagesPage.tsx'));
const AdminLegalPageEditorPage = lazy(() => import('./pages/admin/AdminLegalPageEditorPage.tsx'));
const AdminContactInquiriesPage = lazy(() => import('./pages/admin/AdminContactInquiriesPage.tsx'));
const NotFoundPage = lazy(() => import('./pages/NotFoundPage.jsx'));

function ScrollToTop() {
  const { pathname, search } = useLocation();
  // The page a product was opened from, for seller analytics (utils/viewSource.ts).
  useEffect(() => {
    rememberPage(pathname + search);
  }, [pathname, search]);
  // Braces matter: newer browsers return a Promise from scrollTo, and an effect
  // must return nothing or a cleanup function.
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [pathname]);
  return null;
}

export default function App() {
  return (
    <>
      <ScrollToTop />
      <RouteSeo />
      <AppRoutes>
        <Route element={<Layout />}>
          <Route index element={<HomePage />} />
          <Route path="shop" element={<ShopPage />} />
          <Route path="category/*" element={<CategoryPage />} />
          <Route path="brands" element={<BrandsPage />} />
          <Route path="brand/:slug" element={<BrandPage />} />
          <Route path="collections/:slug" element={<CollectionPage />} />
          <Route path="store/:slug" element={<StorePage />} />
          <Route path="product/:id" element={<ProductPage />} />
          <Route path="campaigns" element={<CampaignsPage />} />
          <Route path="campaigns/:slug" element={<CampaignPage />} />
          <Route path="how-it-works" element={<HowItWorksPage />} />
          <Route path="how-it-works/customer" element={<GuidePage key="customer" type="customer" />} />
          <Route path="how-it-works/seller" element={<GuidePage key="seller" type="seller" />} />
          <Route path="help" element={<HelpCenterPage />} />
          <Route path="help/:slug" element={<HelpArticlePage />} />
          <Route path="cookie-policy" element={<CookiePolicyPage />} />
          {/* Written and published by admins (docs/LEGAL_PAGES.md). The built-in privacy notice shows until theirs is. */}
          <Route path="about" element={<AboutPage />} />
          <Route path="contact" element={<ContactPage />} />
          <Route path="privacy-policy" element={<LegalDocumentPage key="privacy" slug="privacy-policy" fallback={<PrivacyPolicyPage />} />} />
          <Route path="return-refund-policy" element={<LegalDocumentPage key="returns" slug="return-refund-policy" />} />
          <Route path="terms-and-conditions" element={<LegalDocumentPage key="terms" slug="terms-and-conditions" />} />
          <Route path="seller-policy" element={<LegalDocumentPage key="seller" slug="seller-policy" />} />
          <Route path="legal/:slug" element={<LegalDocumentPage key="other" />} />
          <Route path="account-closed" element={<AccountClosedPage />} />
          <Route element={<GuestRoute />}>
            <Route path="login" element={<LoginPage />} />
            <Route path="register" element={<RegisterPage />} />
            <Route path="verify-email" element={<VerifyEmailPage />} />
            <Route path="verify-identity" element={<TwoFactorPage />} />
            <Route path="restore-account" element={<RestoreAccountPage />} />
            <Route path="forgot-password" element={<ForgotPasswordPage />} />
          </Route>
          <Route element={<ProtectedRoute />}>
            <Route path="checkout" element={<CheckoutPage />} />
            {/* Account area: one sidebar layout for the account, orders and admin pages. */}
            <Route element={<AccountLayout />}>
              <Route path="account">
                <Route element={<ShopperRoute />}>
                  <Route index element={<AccountOverview />} />
                  <Route path="profile" element={<ProfileForm />} />
                  <Route path="coupons" element={<MyCouponsPage />} />
                  <Route path="refer-a-friend" element={<ReferFriendPage />} />
                  <Route path="questions" element={<MyQuestionsPage />} />
                  <Route path="stock-notifications" element={<StockNotificationsPage />} />
                  {/* Its old address: links in emails sent before. */}
                  <Route path="alert-preferences" element={<Navigate to="/settings/notifications" replace />} />
                  <Route path="messages/:conversationId?" element={<MessagesPage />} />
                </Route>
                <Route path="orders" element={<Navigate to="/my-orders" replace />} />
                <Route path="wishlist" element={<Navigate to="/wishlist" replace />} />
                <Route path="notifications" element={<NotificationHistoryPage />} />
                <Route path="addresses" element={<AddressBook />} />
                <Route path="security" element={<AccountSecurity />} />
                <Route path="privacy" element={<PrivacyDataPage />} />
              </Route>
              <Route element={<ShopperRoute />}>
                <Route path="settings" element={<Navigate to="/settings/notifications" replace />} />
                <Route path="settings/notifications" element={<NotificationSettingsPage />} />
              </Route>
              <Route path="wishlist" element={<WishlistPage />} />
              {/* A message from the ShopSphere team: what its notification and email link to. Any role. */}
              <Route path="messages/:id" element={<ReceivedMessagePage />} />
              <Route path="my-orders" element={<MyOrdersPage />} />
              <Route path="my-cancellations" element={<MyCancellationsPage />} />
              <Route path="my-orders/:id" element={<OrderDetailsPage />} />
              <Route element={<AdminRoute />}>
                <Route path="admin" element={<Navigate to="/admin/dashboard" replace />} />
                <Route path="admin/profile" element={<AdminProfilePage />} />
                <Route path="admin/dashboard" element={<AdminDashboardPage />} />
                <Route path="admin/orders" element={<AdminOrdersPage />} />
                <Route path="admin/cancellations" element={<AdminCancellationsPage />} />
                <Route path="admin/product-analytics" element={<AdminProductAnalyticsPage />} />
                {/* Failed searches are the first tab of Product analytics now; old links still work. */}
                <Route path="admin/search-insights" element={<Navigate to="/admin/product-analytics" replace />} />
                <Route path="admin/users" element={<AdminUsersPage />} />
                <Route path="admin/users/:id" element={<AdminUserDetailsPage />} />
                <Route path="admin/sellers" element={<AdminSellersPage />} />
                <Route path="admin/questions" element={<AdminQuestionsPage />} />
                <Route path="admin/help-articles" element={<AdminHelpArticlesPage />} />
                <Route path="admin/help-articles/new" element={<AdminHelpArticleFormPage />} />
                <Route path="admin/help-articles/:id/edit" element={<AdminHelpArticleFormPage />} />
                <Route path="admin/legal-pages" element={<AdminLegalPagesPage />} />
                <Route path="admin/legal-pages/new" element={<AdminLegalPageEditorPage />} />
                <Route path="admin/legal-pages/:id" element={<AdminLegalPageEditorPage />} />
                <Route path="admin/contact-inquiries" element={<AdminContactInquiriesPage />} />
                <Route path="admin/assistant" element={<AdminAssistantAnalyticsPage />} />
                <Route path="admin/search-analytics" element={<AdminSearchAnalyticsPage />} />
                <Route path="admin/assistant-evaluation" element={<AdminAssistantEvaluationPage />} />
                <Route path="admin/listing-moderation" element={<AdminListingModerationPage />} />
                <Route path="admin/price-anomaly" element={<AdminPriceAnomalyPage />} />
                <Route path="admin/flagged-chats" element={<AdminFlaggedChatsPage />} />
                <Route path="admin/flagged-chats/:flagId" element={<AdminFlaggedChatReviewPage />} />
                <Route path="admin/cod-risk" element={<AdminCodRiskPage />} />
                <Route path="admin/moderation-center" element={<AdminModerationCenterPage />} />
                <Route path="admin/campaigns" element={<AdminCampaignsPage />} />
                <Route path="admin/campaigns/new" element={<AdminCampaignFormPage />} />
                <Route path="admin/campaigns/:id" element={<AdminCampaignDetailsPage />} />
                <Route path="admin/campaigns/:id/edit" element={<AdminCampaignFormPage />} />
                <Route path="admin/products" element={<AdminProductsPage />} />
                <Route path="admin/products/new" element={<AdminProductFormPage />} />
                <Route path="admin/products/:id/edit" element={<AdminProductFormPage />} />
                <Route path="admin/coupons" element={<AdminCouponsPage />} />
                <Route path="admin/coupons/new" element={<AdminPromoCodeFormPage />} />
                <Route path="admin/coupons/:id" element={<AdminPromoCodePage />} />
                <Route path="admin/coupons/:id/edit" element={<AdminPromoCodeFormPage />} />
                <Route path="admin/referrals" element={<AdminReferralsPage />} />
                <Route path="admin/messages" element={<AdminMessagesPage />} />
                <Route path="admin/messages/new" element={<AdminMessageFormPage />} />
                <Route path="admin/messages/:id" element={<AdminMessageDetailsPage />} />
                <Route path="admin/messages/:id/edit" element={<AdminMessageFormPage />} />
                {/* Announcements became Admin Messages; old links still work. */}
                <Route path="admin/announcements" element={<Navigate to="/admin/messages" replace />} />
                <Route path="admin/emails" element={<AdminEmailsPage />} />
                <Route path="admin/consent" element={<AdminConsentPage />} />
                <Route path="admin/account-deletions" element={<AdminAccountDeletionsPage />} />
                <Route path="admin/audit-logs" element={<AdminAuditLogsPage />} />
                <Route path="admin/security" element={<AdminSecurityHeadersPage />} />
                <Route path="admin/database" element={<AdminDatabaseMaintenancePage />} />
                <Route path="admin/categories" element={<AdminCategoriesPage />} />
                <Route path="admin/categories/new" element={<AdminCategoryFormPage />} />
                <Route path="admin/categories/:id/edit" element={<AdminCategoryFormPage />} />
                <Route path="admin/brands" element={<AdminBrandsPage />} />
                <Route path="admin/brands/new" element={<AdminBrandFormPage />} />
                <Route path="admin/brands/:id/edit" element={<AdminBrandFormPage />} />
              </Route>
              {/* Seller Center: seller accounts only (the API checks again on every call). */}
              <Route path="seller" element={<SellerRoute />}>
                <Route index element={<SellerOverview />} />
                <Route path="analytics" element={<SellerAnalytics />} />
                <Route path="analytics/advanced" element={<SellerAdvancedAnalytics />} />
                <Route path="analytics/performance" element={<SellerPerformanceAnalytics />} />
                <Route path="analytics/product-discovery" element={<SellerProductDiscovery />} />
                <Route path="products" element={<SellerProducts />} />
                <Route path="products/new" element={<SellerProductForm />} />
                <Route path="products/:id/edit" element={<SellerProductForm />} />
                <Route path="orders" element={<SellerOrders />} />
                <Route path="orders/:id" element={<SellerOrderDetails />} />
                <Route path="notes" element={<SellerNotes />} />
                <Route path="questions" element={<SellerQuestions />} />
                <Route path="notifications" element={<NotificationHistoryPage />} />
                <Route path="messages/:conversationId?" element={<MessagesPage />} />
                <Route path="inventory" element={<SellerInventory />} />
                <Route path="inventory-alerts" element={<SellerInventoryAlerts />} />
                <Route path="shop" element={<SellerShop />} />
              </Route>
            </Route>
          </Route>
          <Route path="*" element={<NotFoundPage />} />
        </Route>
      </AppRoutes>
    </>
  );
}
