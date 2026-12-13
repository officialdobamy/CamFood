-- Seller's WhatsApp number (digits after +60), set from admin.html. Empty hides the button.
insert into public.site_settings (key, value) values ('whatsapp', '') on conflict (key) do nothing;
