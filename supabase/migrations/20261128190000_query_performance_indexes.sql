-- 20261128190000_query_performance_indexes.sql
-- High performance composite indexes for fast catalog searches, vendor dashboards, customer order tracking, and delivery dispatch.

-- 1. Accelerate public catalog and vendor storefront listings
CREATE INDEX IF NOT EXISTS idx_products_vendor_active_created
    ON public.products (vendor_id, is_active, created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_products_category_active_created
    ON public.products (category_id, is_active, created_at DESC, id DESC);

-- 2. Accelerate customer address resolution during checkout
CREATE INDEX IF NOT EXISTS idx_customer_addresses_user_pref
    ON public.customer_addresses (user_id, is_default DESC, updated_at DESC);

-- 3. Accelerate order management and status transitions
CREATE INDEX IF NOT EXISTS idx_orders_vendor_status_created
    ON public.orders (vendor_id, status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_orders_customer_status_created
    ON public.orders (customer_id, status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_orders_assigned_dispatch
    ON public.orders (assigned_delivery_boy_id, status, created_at DESC)
    WHERE assigned_delivery_boy_id IS NOT NULL;

-- 4. Accelerate delivery staff availability and online dispatch filtering
CREATE INDEX IF NOT EXISTS idx_profiles_delivery_dispatch
    ON public.profiles (role, is_active, availability_status);
