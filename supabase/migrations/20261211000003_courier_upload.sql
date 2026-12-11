-- Courier photo uploads (price and receipt photos) for the order they carry.
-- mark_purchased needs a receipt_attachment_path, and api.prepare_order_upload is for customers only,
-- so the courier gets its own slot check. The edge signs orders/<order_id>/<uuid>.<ext>.

CREATE FUNCTION api.prepare_courier_upload(p_order_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid;
  v_role text;
  v_order app.orders%ROWTYPE;
  v_count int;
  v_pending int;
BEGIN
  v_uid := auth.uid();
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'unauthenticated' USING ERRCODE = 'PT401';
  END IF;

  SELECT p.role INTO v_role FROM app.profiles p WHERE p.id = v_uid;
  IF v_role IS DISTINCT FROM 'courier' THEN
    RAISE EXCEPTION 'transition_not_allowed' USING ERRCODE = 'PT403';
  END IF;

  IF p_order_id IS NULL THEN
    RAISE EXCEPTION 'invalid_payload:order_id' USING ERRCODE = 'PT400';
  END IF;

  -- Serialize per order so the photo limit cannot be raced.
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('courier-upload:' || p_order_id::text, 0)
  );

  SELECT * INTO v_order FROM app.orders o WHERE o.id = p_order_id;
  -- Another courier's order looks the same as a missing one.
  IF NOT FOUND OR v_order.courier_id IS DISTINCT FROM v_uid THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = 'PT404';
  END IF;

  -- Photos are taken at the shop only: the price photo and the receipt.
  IF v_order.state NOT IN ('at_source', 'price_pending') THEN
    RAISE EXCEPTION 'transition_not_allowed' USING ERRCODE = 'PT403';
  END IF;

  -- Every slot handed out counts, used or not, so signed URLs cannot be collected past the cap.
  DELETE FROM app.pending_order_uploads pu
  WHERE pu.user_id = v_uid AND pu.created_at <= now() - interval '24 hours';

  SELECT count(*)::int INTO v_pending
  FROM app.pending_order_uploads pu
  WHERE pu.order_id = p_order_id AND pu.user_id = v_uid;

  SELECT count(*)::int INTO v_count
  FROM storage.objects so
  WHERE so.bucket_id = 'order-photos'
    AND so.name LIKE 'orders/' || p_order_id::text || '/%';

  IF GREATEST(v_pending, v_count) >= 10 THEN
    RAISE EXCEPTION 'rate_limited' USING ERRCODE = 'PT429';
  END IF;

  INSERT INTO app.pending_order_uploads (user_id, order_id) VALUES (v_uid, p_order_id);

  RETURN jsonb_build_object('order_id', p_order_id);
END;
$$;

REVOKE ALL ON FUNCTION api.prepare_courier_upload(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION api.prepare_courier_upload(uuid) TO authenticated;
