/* =========================================================
   DERA SHANWARI — INSTANT-BOOT OFFLINE-FIRST CUSTOMER PWA
   - Preserves production Firebase project & named Firestore DB
   - Dynamic Tables & Menu + Live Price Validation at Checkout
   - High-Entropy Token-Gated Order Tracking (publicOrderTracking/{token})
   - Private Payment Proof Upload + Pending Review Workflow (Never Self-Paid)
   - Durable IndexedDB Offline Queue with Reconcile-Before-Retry
   - PWA Service Worker, Safe App Updates & Install Prompt
   ========================================================= */
import { resolveFirebaseRuntime, IMG_BASE } from './shared/firebase-config.js';
import { initFirebaseBundle } from './shared/firebase-sdk-loader.js';
import {
  SCHEMA_VERSION,
  escapeHtml,
  toPkrInt,
  formatPkr,
  normalizePhoneKey,
  normalizeTable,
  normalizeTableId,
  normalizeOrderStatus,
  normalizeMenuItem,
  resolveMenuVariants,
  normalizeDailyDeal,
  isDealActiveNow,
  normalizeCustomerProfile,
  normalizeCustomerAddress,
  computeOrderTotals,
  generateTrackingToken,
  generateIdempotencyKey
} from './shared/schema.js';
import { DurableOfflineQueue } from './shared/offline-queue.js';
import {
  withActionLock,
  showConfirmDialog,
  renderSyncStateBadge,
  formatAgeShort
} from './shared/ui-helpers.js';

const runtime = resolveFirebaseRuntime();

const CACHE_KEYS = {
  CATALOG: 'dera_cust_catalog_v2',
  DEALS: 'dera_cust_daily_deals_v2',
  SETTINGS: 'dera_cust_settings_v2',
  PROFILE: 'dera_cust_profile_v2',
  ADDRESSES: 'dera_cust_addresses_v2',
  FAVORITES: 'dera_cust_favorites_v2',
  ORDERS: 'dera_cust_orders_v2',
  NOTIFY_ENABLED: 'dera_cust_notify_enabled_v2',
  LAST_DEAL_ALERT_ID: 'dera_cust_last_deal_alert_v2',
  THEME: 'dera_cust_theme_v2'
};

const DEFAULT_SETTINGS = {
  name: 'Dera Shanwari',
  phone: '0343-0100786',
  phoneDial: '03430100786',
  whatsappIntl: '923430100786',
  defaultDeliveryFeePkr: 150,
  taxPercent: 0,
  easypaisaNumber: '0343-0100786',
  easypaisaTitle: 'Dera Shanwari Restaurant',
  jazzcashNumber: '0343-0100786',
  jazzcashTitle: 'Dera Shanwari Restaurant'
};

const FALLBACK_TABLES = Array.from({ length: 10 }, (_, i) => normalizeTable(`table_${i + 1}`, {
  code: `T${i + 1}`,
  label: `Table ${i + 1}`,
  zone: i < 6 ? 'Hall' : '2nd Floor',
  capacity: i === 4 || i === 5 ? 6 : 4,
  status: 'available'
}));

// Built-in offline fallback menu (overridden automatically by live Firestore `menuItems`)
const RAW_MENU = [
  ["150e5e86-2dec-4e23-a0d5-54986cb9d124","Bar B Q","Leg Piece",400,"1fbad481-ddd6-4f95-bb65-f7829354080b.png"],
  ["c8f82ce6-5866-44ff-9972-cb5119a0d7d4","Bar B Q","Chest Piece",450,"4e54c62a-4015-41ba-bb8e-733f4731ddd4.png"],
  ["2f379d99-2ccd-4471-8ed7-bad06e134899","Bar B Q","Chicken Tikka Boti",170,"390dc1ce-d6e2-4d30-aad3-902c7643a24a.png"],
  ["912c8e4f-6694-4f5c-af1a-a97003ecf4eb","Bar B Q","Malai Boti",240,"40741c1b-4074-488e-b809-ccbfdab13af7.png"],
  ["94fa7dfd-e72f-46e6-991e-86647b45843a","Bar B Q","Chicken Kabab",170,"a3c0f51e-c1e8-40ce-86df-0bd2def08470.png"],
  ["09b0946c-60bf-4d41-a0f2-94a0c1940828","Bar B Q","Beef Kabab",900,"e8b0b17c-fd6e-41a8-86c4-e77f9eed8f61.png"],
  ["ea1cc4f2-5dd4-440c-b20c-cea089be57eb","Bar B Q","Reshmi Kabab",1000,"206cb609-0764-4618-a274-23f10712cf34.png"],
  ["2eb81b9a-2e0a-4f3f-851a-6a5e767e85f6","Chicken Karahi","Chicken Karahi",2400,"869593e7-89e4-4fce-a09a-17e598526672.png",[["var_full","Full",2400],["var_half","Half",1300]]],
  ["56f463fa-d8ba-447d-89b7-18a4351324dd","Chicken Karahi","Chicken Achari Karahi",2500,"695caafc-f7d6-4ee7-a484-349f35007f7c.png",[["var_full","Full",2500],["var_half","Half",1350]]],
  ["672ae722-4391-4666-af51-634be2dfd4c8","Chicken Karahi","Chicken Black Pepper Karahi",2500,"73a646e0-f651-4908-a399-6bfb8649c187.png",[["var_full","Full",2500],["var_half","Half",1350]]],
  ["f7052b13-a104-43f3-820a-1b6557feb8b1","Chicken Karahi","Chicken White Karahi",2600,"33f5205c-b36d-413a-96c8-9cbc202d9caa.png",[["var_full","Full",2600],["var_half","Half",1400]]],
  ["fbba1b67-12b3-4b21-abd6-76ce5a4fba49","Chicken Karahi","Shanwari Special Chicken Karahi",2650,"4cae38f6-440a-4df1-9c4e-934c4622bc2a.png",[["var_full","Full",2650],["var_half","Half",1450]]],
  ["48b9de9d-6614-4ab7-bf91-51633ed2f2b7","Chicken Karahi","Chicken Malai Boti Karahi",2700,"fac5a968-57fb-49cb-900c-e09d7385b533.png",[["var_full","Full",2700],["var_half","Half",1450]]],
  ["7638944d-73ba-45e5-a2d6-ee5198060a66","Chicken Karahi","Chicken Tikka Karahi",2200,"134d1215-ec4a-4123-8658-b013d5894350.png",[["var_full","Full",2200],["var_half","Half",1200]]],
  ["8a15ee3a-5821-494a-a425-aaa9b65b20f4","Chicken Karahi","Chicken Kabab Karahi",2200,"4f69ca91-6d92-404c-80ae-2be2ddb93d5d.png",[["var_full","Full",2200],["var_half","Half",1200]]],
  ["49b191cc-f9c9-42a0-8976-01b73b8c8512","Mutton Karahi","Mutton Sada Karahi",4200,"4b4fd4f7-df66-4496-afa7-36d3eba0d379.png",[["var_full","Full",4200],["var_half","Half",2200]]],
  ["c8a2c62d-1d9f-4071-be39-c3b9e5f7ab5c","Mutton Karahi","Mutton Achari Karahi",4300,"fd3e9846-5f0b-4566-a5e4-0c017594e7bf.png",[["var_full","Full",4300],["var_half","Half",2250]]],
  ["25e3967c-e86a-44e4-b39d-d4f0545c4681","Mutton Karahi","Mutton Black Pepper Karahi",4300,"118a47cb-b12a-48c2-991d-d819f1cc2c82.png",[["var_full","Full",4300],["var_half","Half",2250]]],
  ["d46304b9-927f-44bf-8342-bb6bff0bac1e","Mutton Karahi","Mutton Peshawari Karahi",4300,"04117cbf-bffa-4f09-aaf7-7bfb8445211e.png",[["var_full","Full",4300],["var_half","Half",2250]]],
  ["39915ea8-6d26-44d2-98b0-aba98604a7c3","Mutton Karahi","Mutton White Karahi",4500,"cda2dcaa-214a-4c52-9414-36b2f18e064e.png",[["var_full","Full",4500],["var_half","Half",2350]]],
  ["ca7fe268-d783-42ec-9394-a20c2747f9d5","Mutton Karahi","Mutton Zaitoon Karahi",4600,"2c5fb187-eafe-4fca-91b2-c4b78bf61300.png",[["var_full","Full",4600],["var_half","Half",2400]]],
  ["f3f2e769-35b5-4893-b1ed-633ba748bbff","Mutton Karahi","Shanwari Special Mutton Karahi",4700,"bce6caf8-b183-4726-b909-dfb554bd1ee7.png",[["var_full","Full",4700],["var_half","Half",2450]]],
  ["f5c866eb-cfd2-478e-bb96-656493747b6f","Mutton Karahi","Mutton Namkeen Karahi",4200,"b22718c7-9d6c-4562-a204-1feab6ffcf48.png",[["var_full","Full",4200],["var_half","Half",2200]]],
  ["95ca9352-3e75-457c-b107-f510a4292482","Mutton Karahi","Dera Special Mutton Khana",4600,"84ec48b6-b3b0-4702-9302-30b017612629.png",[["var_full","Full",4600],["var_half","Half",2400]]],
  ["3ac112d9-80a8-4aad-bb1f-a38fa810e580","Beef Karahi","Beef Sada Karahi",2300,"b58b6af1-c0db-49e8-ae86-750c4ea233e9.png",[["var_full","Full",2300],["var_half","Half",1250]]],
  ["1340a11e-e495-4dad-91e2-6cdac55c0eef","Beef Karahi","Beef Achari Karahi",2350,"65b5ee2b-fdc5-4423-890b-f9b36b501664.png",[["var_full","Full",2350],["var_half","Half",1280]]],
  ["8930694a-6e37-4836-b1ce-a819281b6315","Beef Karahi","Beef Black Pepper Karahi",2500,"b34fc29a-cf32-4f23-849b-8597271c5c86.png",[["var_full","Full",2500],["var_half","Half",1350]]],
  ["06ee7bfb-6ccd-4e4d-a385-615108d0ca44","Beef Karahi","Special Shanwari Beef Karahi",2500,"9c44e329-969b-41dc-957c-7362bad28817.png",[["var_full","Full",2500],["var_half","Half",1350]]],
  ["12739d89-8918-40f2-8660-556cb033c340","Beef Karahi","Beef White Karahi",2600,"5c296cea-ca9d-479c-8d43-4c90e22f66a4.png",[["var_full","Full",2600],["var_half","Half",1400]]],
  ["e1a994b5-97b1-4d50-adc0-0b3c163cfa84","Beef Karahi","Beef Zaitoon Karahi",2700,"3304cdf6-4d8f-4e18-a9f1-edbc05512d92.png",[["var_full","Full",2700],["var_half","Half",1450]]],
  ["8ab481c7-852f-4f6f-8422-b3cce8432e13","Handi","Chicken Achari Handi",2300,"e642c1ec-41ab-4ec8-86d8-a107fa265027.png",[["var_full","Full",2300],["var_half","Half",1250]]],
  ["34db532d-092a-455e-9ea7-abac959c41a3","Handi","Chicken White Handi",2500,"871eeda4-0452-4767-b903-69c3a557ec00.png",[["var_full","Full",2500],["var_half","Half",1350]]],
  ["ce301277-6acd-41ec-b343-c7d46eee443a","Handi","Creamy Jalfrezi Handi",1800,"49129a82-57f6-40c4-aa0f-ad4927be5f87.png",[["var_full","Full",1800],["var_half","Half",950]]],
  ["dc02ef0f-d610-4e61-a3ce-3c9bc089ebf5","Daal & Sabzi","Daal Chana Sada",250,"fe4e3410-41ee-4652-b524-19de00fe18bc.png"],
  ["35fb737b-536c-4eff-9fe7-c20ba2973b96","Daal & Sabzi","Mix Sabzi",200,"a56e7456-f128-4d40-ac26-958696e97d81.png"],
  ["8ca72c61-4b47-40f3-9720-1aae1a8f9b2a","Daal & Sabzi","Daal Maash",350,"f4852480-8b5e-4367-8615-0554dcdae2da.png"],
  ["5a464221-910b-4754-8bb2-293cf9adea6a","Daal & Sabzi","Shahi Daal",600,"de0827dc-36db-4429-bbf4-aa8e33974271.png"],
  ["2afd55c7-15ad-41a6-a8fd-79293ba83198","Rice","Chicken Biryani",350,"7eb6f1c0-6011-400d-b306-3a9cecaa4b60.png"],
  ["08148960-ac58-4bce-bee7-275da1d38c04","Rice","Chicken Kabuli Pulao",650,"f30e7678-1784-4d5c-a0e8-f9a93b1091d0.png"],
  ["6e7f4fd0-8e69-447d-8877-5bf8da8949a4","Naan-Roti","Naan / Roti",20,"39f602b3-fb51-404d-b571-7089813b2a43.png"],
  ["c923ea1e-435d-4ddc-b2fc-462550dd1e03","Salad & Raita","Fresh Salad",100,"c12b858a-8237-4cc0-9695-421d4f9e270f.png"],
  ["39d4676e-7967-4d8d-8f48-297cdd92a4d6","Salad & Raita","Kachumar Salad",150,"5835d757-bff6-4f58-9ce9-ac8651cdb2d6.png"],
  ["6cb6083d-a06b-422a-8234-a4e0f573ba74","Salad & Raita","Russian Salad",400,"3c15a23f-f1bd-4e3e-8ffc-374423a1e25d.png"],
  ["081f6064-1a4a-43d4-bccd-e6245f2831ed","Salad & Raita","Raita",60,"7b3fd033-da4c-4e29-b463-7c3ce299a38f.png"],
  ["1202852f-f8ea-4069-a29e-cd7770cce29b","Pizza","Chicken Supreme Pizza",700,"3e3ed5e5-fa86-4a02-96a8-3b612da55f0d.png",[["var_small","Small",700],["var_medium","Medium",1100],["var_large","Large",1600]]],
  ["61ff22ac-7d50-445a-8925-6522f47cd558","Pizza","Chicken Fajita Pizza",700,"a21ca80b-5b6d-4f00-a634-e966f55b2f2d.png",[["var_small","Small",700],["var_medium","Medium",1100],["var_large","Large",1600]]],
  ["e8ceaa49-8991-4e4a-a293-01eb26c2c5b3","Pizza","Chicken Bar B.Q Pizza",700,"d03ae756-0734-47e7-9b3f-b4b540d67eee.png",[["var_small","Small",700],["var_medium","Medium",1100],["var_large","Large",1600]]],
  ["252dd32e-6fa9-4865-83d6-370dc0b14585","Pizza","Achari Pizza",700,"972152f6-7934-419d-a0cd-3a04048931c8.png",[["var_small","Small",700],["var_medium","Medium",1100],["var_large","Large",1600]]],
  ["b0f465ca-403e-49d8-b67c-503928c8e7ae","Pizza","Chicken Tikka Pizza",700,"3632cce0-16cd-4f45-b367-3ba374b87dbe.png",[["var_small","Small",700],["var_medium","Medium",1100],["var_large","Large",1600]]],
  ["4d7b0ff8-f0eb-4721-981b-44ef2bee79c2","Pizza","Cheese Lovers Pizza",700,"e3578770-91a7-45a6-bdf3-7b0d9c3aaf53.png",[["var_small","Small",700],["var_medium","Medium",1100],["var_large","Large",1600]]],
  ["087c0f18-2960-470a-bed1-a32180ad7d3e","Pizza","Vegetarian Pizza",700,"fc2c51a4-4826-4d35-b610-7add46048851.png",[["var_small","Small",700],["var_medium","Medium",1100],["var_large","Large",1600]]],
  ["09681d7e-971b-4b1a-96a1-66cda9a3da76","Pizza","Hot & Spicy Pizza",700,"f9999dd2-b6a1-404a-ba5f-81149e0ca65d.png",[["var_small","Small",700],["var_medium","Medium",1100],["var_large","Large",1600]]],
  ["4a4f1621-2219-47f2-83c1-19facf2a4548","Special Pizza","Kabab Crust Pizza",1250,"96cb981d-bb22-4597-b720-a17e3652716e.png",[["var_medium","Medium",1250],["var_large","Large",1800]]],
  ["3e140029-a0f7-49b0-9d38-ca074f7e7153","Special Pizza","Stuff Crust Pizza",1250,"1b23e212-86d8-4f39-a5b1-93566e13eefe.png",[["var_medium","Medium",1250],["var_large","Large",1800]]],
  ["a179c544-3fa1-4615-96a3-baaf11f0dacc","Special Pizza","Crown Crust Pizza",1250,"3f81c8dc-1029-4856-a566-ccba2e0155ef.png",[["var_medium","Medium",1250],["var_large","Large",1800]]],
  ["a86132d1-1f6d-480d-895a-0ebe2168f4d6","Special Pizza","Stuff Crust Kabab Pizza",1250,"e190cc63-73c4-48c2-8cb3-99db8040cefd.png",[["var_medium","Medium",1250],["var_large","Large",1800]]],
  ["c2014444-120f-4f8b-8bb6-30bc91f5079b","Special Pizza","Malai Botti Pizza",1250,"6c5372a7-c821-4bd0-8fca-e3f2dc79f60f.png",[["var_medium","Medium",1250],["var_large","Large",1800]]],
  ["7ec43adb-b709-4742-8978-844dd47db7ca","Special Pizza","Extra Topping",100,"cde5292d-22cb-46a2-a792-8d4484fa7e1c.png"],
  ["628fbfec-ee0d-4804-a5b9-c5331c1d8ab0","Burgers","Zinger Burger",380,"7b808cb2-c1ba-43ec-a862-4cc649f04db6.png"],
  ["7fbe11b9-646c-4b07-b452-eb6c36e83467","Burgers","Zinger with Cheese",430,"c022db6a-67d9-437e-950b-228dbcf8aec1.png"],
  ["47a9a93f-6877-442d-8101-3ce6ffcd03af","Burgers","Chicken Petty Burger",300,"74dc0d1b-2a46-41aa-8529-12aa95c93bae.png"],
  ["10564386-7112-4d77-966b-4dc97b512822","Burgers","Chicken Burger with Cheese",330,"56250f44-854e-4131-887d-f70cd0422159.png"],
  ["12b03816-440f-4577-a0f5-5ba0d977ef6f","Burgers","Tower Burger",450,"c251ee0f-1965-4c21-9066-04006f16d52f.png"],
  ["a3ca3de4-aaf3-4255-bb80-8c9ccd9739de","Burgers","Double Decker Burger",550,"c6d23f71-443b-4f90-bddd-41caf6ea04aa.png"],
  ["a0a0cb9c-b239-4708-aa2f-7822d1797390","Rolls & Shawarma","Chicken Paratha Roll",240,"10e24d62-5be7-4424-9541-0f393a25c4cf.png"],
  ["4293bd3c-f774-4c13-90aa-d3bf49a491a2","Rolls & Shawarma","Chicken Cheese Paratha Roll",290,"6e61ccbd-1ba3-47d0-bb85-8a5ca35bcd7f.png"],
  ["c105b7a5-7285-4630-9033-c456f4e5d598","Rolls & Shawarma","Zinger Paratha Roll",350,"2a25a866-805f-4074-8edd-1a6e358a749b.png"],
  ["e5d9f860-56eb-4bac-8f8b-c9a9efd17571","Rolls & Shawarma","Zinger Cheese Paratha Roll",390,"1adb7af6-67cc-4660-8dc8-81b9f4c48ef7.png"],
  ["14108232-ac0c-429d-b07f-965d0dc00ca2","Rolls & Shawarma","Chicken Shawarma",200,"a13c1b7c-9001-449f-b76a-6537b3db1011.png"],
  ["444a9069-cbe5-4f74-9d14-d1adab9134a6","Rolls & Shawarma","Chicken Cheese Shawarma",250,"52a6b62f-64b8-467f-a0fa-f9fd68a8a478.png"],
  ["97a785e4-603b-49e1-a90c-c3ebd966e1b2","Rolls & Shawarma","Zinger Shawarma",320,"bdc8c46e-9e58-419c-bd8a-1377df95c135.png"],
  ["8d970237-78bb-4b4a-96ac-490a9feb643a","Rolls & Shawarma","Zinger Cheese Shawarma",370,"613eb19f-f547-42f2-90b8-1bafef093eee.png"],
  ["ab5f92ba-ed6b-4f4f-8e9a-3fea4134cc8d","Wings & Fries","B.B.Q Wings (6)",350,"711844da-7fba-42cb-bedc-02db54b3dadc.png"],
  ["44dd7165-d20b-4600-b2b9-04d7297127d5","Wings & Fries","Hot Wings (6)",350,"453b4e06-a420-42de-83ac-9fa96413abe4.png"],
  ["f841c472-e57a-4f8b-affa-cf40dc9d3949","Wings & Fries","Nuggets",350,"c31db058-bf93-469a-bbae-e1aa56c8d552.png"],
  ["4254da2c-8fe6-4bba-85c9-13f6a4801a1f","Wings & Fries","Fries",250,"3c1ffdde-3e6e-4e83-832a-1ad78c6dcc38.png"],
  ["0fcf9d8e-86d4-440a-9f83-2c6f06552d4c","Wings & Fries","Loaded Fries",650,"05aca9b6-d8ae-40fb-a9f4-35af4c3b2e86.png"],
  ["20442745-f3fb-49a6-bba0-5ff81cb4ea06","Pasta","Dera Special Pasta",800,"8ac37ba1-44a5-40b8-8c38-29c221ccb038.png"],
  ["1498a666-1250-41f5-9d25-1fea2a090e75","Pasta","Crunchy Pasta",700,"0009e25e-4466-4196-9e4a-51dff9d77df0.webp"],
  ["05119725-572d-41e1-9242-d0aa07a2b528","Sweets","Kheer Special",300,"a8c5bdaf-dc98-43d4-9cda-e58cf1c33a44.png"],
  ["89651f8e-6fc8-487e-ac3a-e26986767268","Sweets","Gajar Halwa",400,"812ee795-ba07-45e8-a951-3bb45b7c7a8c.png"],
  ["efb7651c-5a2f-4611-a6ff-b711ed0e90e2","Chai","Karak Chai",70,"c9613b9b-d964-4f93-9ea5-bc30795d483b.png"],
  ["70cd5906-9ce4-4d0e-ae28-ca554f88d8b4","Chai","Gur Wali Chai",80,"ccea1024-72cb-4706-b720-398bf5276f0f.png"],
  ["46f586f7-2eed-4c87-88c1-2f61deb4f0e7","Chai","Doodh Patti",100,"888a0928-1765-4e97-a836-47540583157c.png"],
  ["a6153491-4bb0-4bc3-9c25-b8a23b7be9af","Chai","Dera Special Chai",150,"277443a8-1797-4ba1-adb8-7e82236eb2ea.png"],
  ["36f69a48-bda7-4d34-8efd-53532b386c0a","Drinks","Cold Drinks & Water",60,"b876d884-1708-4859-911d-27e805036c3a.png",[
    ["var_water_small","Mineral Water Small (500ml)",60],["var_water_large","Mineral Water Large (1.5 Liter)",120],
    ["var_pepsi_300","Pepsi Regular (300ml)",100],["var_pepsi_500","Pepsi 500ml",140],
    ["var_pepsi_1l","Pepsi 1 Liter",220],["var_pepsi_1_5l","Pepsi 1.5 Liter",280],["var_pepsi_2_25l","Pepsi 2.25 Liter (Jumbo)",350],
    ["var_coke_300","Coca-Cola Regular (300ml)",100],["var_coke_500","Coca-Cola 500ml",140],
    ["var_coke_1l","Coca-Cola 1 Liter",220],["var_coke_1_5l","Coca-Cola 1.5 Liter",280],["var_coke_2_25l","Coca-Cola 2.25 Liter (Jumbo)",350],
    ["var_7up_300","7Up Regular (300ml)",100],["var_7up_500","7Up 500ml",140],
    ["var_7up_1l","7Up 1 Liter",220],["var_7up_1_5l","7Up 1.5 Liter",280],["var_7up_2_25l","7Up 2.25 Liter (Jumbo)",350],
    ["var_sprite_300","Sprite Regular (300ml)",100],["var_sprite_500","Sprite 500ml",140],
    ["var_sprite_1l","Sprite 1 Liter",220],["var_sprite_1_5l","Sprite 1.5 Liter",280],["var_sprite_2_25l","Sprite 2.25 Liter (Jumbo)",350],
    ["var_dew_300","Mountain Dew Regular (300ml)",100],["var_dew_500","Mountain Dew 500ml",140],
    ["var_dew_1l","Mountain Dew 1 Liter",220],["var_dew_1_5l","Mountain Dew 1.5 Liter",280],
    ["var_mirinda_300","Mirinda Regular (300ml)",100],["var_mirinda_1_5l","Mirinda 1.5 Liter",280],
    ["var_fanta_300","Fanta Regular (300ml)",100],["var_fanta_1_5l","Fanta 1.5 Liter",280],
    ["var_sting_300","Sting Energy (300ml)",120],["var_sting_500","Sting Energy (500ml)",160],
    ["var_pakola_300","Pakola Ice Cream Soda (300ml)",100],["var_pakola_1_5l","Pakola Ice Cream Soda (1.5 Liter)",280]
  ]]
];

function buildDefaultMenu() {
  return RAW_MENU.map((r) => normalizeMenuItem(r[0], {
    id: r[0],
    categoryName: r[1],
    name: r[2],
    pricePkr: toPkrInt(r[3]),
    imageFile: r[4] || '',
    available: true,
    variants: Array.isArray(r[5]) ? r[5].map((v) => ({ variantId: v[0], name: v[1], pricePkr: toPkrInt(v[2]) })) : null
  }, IMG_BASE));
}

let fbDb = null;
let fbAuth = null;
let fbStorage = null;
let collection, doc, getDoc, setDoc, updateDoc, deleteDoc, query, where, onSnapshot, runTransaction, serverTimestamp;
let GoogleAuthProvider, signInWithPopup, signOut, onAuthStateChanged, reauthenticateWithPopup, deleteUser, unlink;
let storageRef, uploadBytes;

async function connectFirebaseAsync() {
  const b = await initFirebaseBundle({ needAuth: true, needStorage: true });
  if (!b.available) return false;
  fbDb = b.db;
  fbAuth = b.auth;
  fbStorage = b.storage;
  ({ collection, doc, getDoc, setDoc, updateDoc, deleteDoc, query, where, onSnapshot, runTransaction, serverTimestamp } = b.fs);
  if (b.authApi) {
    ({ GoogleAuthProvider, signInWithPopup, signOut, onAuthStateChanged, reauthenticateWithPopup, deleteUser, unlink } = b.authApi);
  }
  if (b.storageApi) ({ ref: storageRef, uploadBytes } = b.storageApi);
  return true;
}

const state = {
  settings: { ...DEFAULT_SETTINGS },
  menuItems: buildDefaultMenu(),
  dailyDeals: [],
  bannerSlideIdx: 0,
  bannerSlideTimer: null,
  themeMode: 'dark',
  authUser: null,
  customerProfile: normalizeCustomerProfile('guest', { displayName: 'Guest Customer' }),
  savedAddresses: [],
  liveLocationWatchId: null,
  liveLocationActive: false,
  tablesList: [...FALLBACK_TABLES],
  tablesMap: {},
  cart: [],
  orderMode: 'delivery',
  selectedTableId: null,
  guestCount: 2,
  selectedCategory: 'All Menu',
  searchQuery: '',
  onlyFavorites: false,
  favorites: [],
  myOrders: [],
  liveTrackingMap: {},
  paymentMethod: 'Cash',
  proofFile: null,
  proofDataUrl: '',
  deliveryLat: null,
  deliveryLng: null,
  notifyEnabled: false,
  reviewOrderId: null,
  reviewOrderNumber: '',
  reviewStars: 5,
  qrStream: null,
  qrScanTimer: null,
  deferredInstallPrompt: null,
  swWaitingReg: null,
  queueStats: { pendingCount: 0, failedCount: 0, oldestPendingMs: 0, entries: [] }
};

const $ = (id) => document.getElementById(id);
const esc = escapeHtml;

function showToast(msg, isError = false) {
  const el = $('toastNotification');
  if (!el) return;
  el.textContent = msg;
  el.style.borderColor = isError ? '#ef4444' : '';
  el.classList.remove('hidden');
  clearTimeout(showToast._timer);
  showToast._timer = setTimeout(() => el.classList.add('hidden'), isError ? 4200 : 3000);
}

function getActiveTables() {
  const list = state.tablesList.filter((t) => t.isActive !== false);
  return list.length ? list : FALLBACK_TABLES;
}

function getTableInfo(tid) {
  const norm = normalizeTableId(tid);
  if (!norm) return null;
  return getActiveTables().find((t) => t.id === norm) || normalizeTable(norm, {});
}

// ---------------- DURABLE INDEXEDDB OFFLINE QUEUE ----------------
async function writeCustomerOrderToFirestore(orderDoc, trackingDoc) {
  if (!fbDb) throw new Error('Firestore unavailable');

  const finalOrder = {
    ...orderDoc,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp()
  };
  const finalTracking = {
    ...trackingDoc,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp()
  };

  if (orderDoc.orderType === 'dine_in' && orderDoc.tableId) {
    const tblRef = doc(fbDb, 'tables', orderDoc.tableId);
    await runTransaction(fbDb, async (tx) => {
      const tSnap = await tx.get(tblRef);
      tx.set(doc(fbDb, 'orders', orderDoc.id), finalOrder);
      tx.set(doc(fbDb, 'publicOrderTracking', trackingDoc.trackingToken), finalTracking);
      if (tSnap.exists()) {
        const curT = tSnap.data() || {};
        tx.update(tblRef, {
          status: 'occupied',
          activeOrderId: orderDoc.id,
          guestCount: orderDoc.guestCount,
          occupiedAt: curT.occupiedAt || serverTimestamp(),
          updatedAt: serverTimestamp(),
          version: (Number(curT.version) || 1) + 1
        });
      }
    });
  } else {
    await Promise.all([
      setDoc(doc(fbDb, 'orders', orderDoc.id), finalOrder),
      setDoc(doc(fbDb, 'publicOrderTracking', trackingDoc.trackingToken), finalTracking)
    ]);
  }
}

const offlineQueue = new DurableOfflineQueue({
  appId: 'customer_pwa',
  reconciler: async (rec) => {
    // Reconcile before retrying ambiguous timeouts: check token-gated tracking doc
    if (!fbDb || !rec.payload?.trackingDoc?.trackingToken) return false;
    const snap = await getDoc(doc(fbDb, 'publicOrderTracking', rec.payload.trackingDoc.trackingToken));
    return snap.exists();
  },
  executor: async (rec) => {
    if (rec.type === 'CREATE_CUSTOMER_ORDER') {
      await writeCustomerOrderToFirestore(rec.payload.orderDoc, rec.payload.trackingDoc);
      state.myOrders = state.myOrders.map((o) =>
        o.id === rec.entityId ? { ...o, syncState: 'synced', pendingSync: false } : o
      );
      saveMyOrders();
      subscribeToMyOrdersTracking();
    }
  },
  onChange: (stats) => {
    state.queueStats = stats;
    updateSyncBanner();
    if (!$('modalTracker').classList.contains('hidden')) renderTrackerModal();
  }
});

function updateSyncBanner() {
  const banner = $('syncStatusBanner');
  if (!banner) return;
  const { pendingCount, failedCount, oldestPendingMs } = state.queueStats;
  const parts = [];
  if (runtime.mode !== 'production') parts.push(`ENV: ${runtime.mode.toUpperCase()}`);
  if (pendingCount > 0) parts.push(`${pendingCount} order(s) pending sync (${formatAgeShort(oldestPendingMs)})`);
  if (failedCount > 0) parts.push(`${failedCount} order(s) failed sync`);
  if (state.swWaitingReg) parts.push('App update ready');

  const showInstall = Boolean(state.deferredInstallPrompt);
  if (!parts.length && !showInstall) {
    banner.classList.add('hidden');
    banner.innerHTML = '';
    return;
  }

  banner.classList.remove('hidden');
  banner.classList.toggle('has-failed', failedCount > 0);
  banner.classList.toggle('env-banner', showInstall && !pendingCount && !failedCount);
  banner.innerHTML = `
    <span>${esc(parts.join(' • ') || 'Install Dera Shanwari App for instant offline ordering')}</span>
    <div class="ds-sync-banner-actions">
      ${(pendingCount > 0 || failedCount > 0) ? '<button type="button" class="ds-mini-btn" id="btnRetryCustQueue">Retry Sync</button>' : ''}
      ${state.swWaitingReg ? '<button type="button" class="ds-mini-btn" id="btnApplySwUpdate">Reload Update</button>' : ''}
      ${showInstall ? '<button type="button" class="ds-mini-btn" id="btnInstallPwa">Install App</button>' : ''}
    </div>`;

  const retryBtn = $('btnRetryCustQueue');
  if (retryBtn) retryBtn.addEventListener('click', () => offlineQueue.flush({ force: true }));
  const updBtn = $('btnApplySwUpdate');
  if (updBtn) updBtn.addEventListener('click', () => {
    if (state.swWaitingReg && state.swWaitingReg.waiting) {
      state.swWaitingReg.waiting.postMessage({ type: 'SKIP_WAITING' });
    }
  });
  const instBtn = $('btnInstallPwa');
  if (instBtn) instBtn.addEventListener('click', async () => {
    if (!state.deferredInstallPrompt) return;
    state.deferredInstallPrompt.prompt();
    try { await state.deferredInstallPrompt.userChoice; } catch (_) {}
    state.deferredInstallPrompt = null;
    updateSyncBanner();
  });
}

// ---------------- CENTRALIZED THEME MANAGER (LIGHT / DARK / SYSTEM) ----------------
function resolveEffectiveTheme(mode) {
  if (mode === 'light' || mode === 'dark') return mode;
  try {
    return window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
  } catch (_) {
    return 'dark';
  }
}

function applyThemeMode(mode, persist = true) {
  const safeMode = ['light', 'dark', 'system'].includes(mode) ? mode : 'dark';
  state.themeMode = safeMode;
  const effective = resolveEffectiveTheme(safeMode);
  document.documentElement.dataset.theme = effective;
  document.documentElement.dataset.themeMode = safeMode;
  document.documentElement.classList.toggle('dark', effective === 'dark');

  const metaTheme = document.querySelector('meta[name="theme-color"]');
  if (metaTheme) metaTheme.setAttribute('content', effective === 'light' ? '#f8fafc' : '#0b0f17');

  const sun = $('themeIconSun');
  const moon = $('themeIconMoon');
  const lbl = $('themeToggleLabel');
  if (sun) sun.classList.toggle('hidden', effective === 'light');
  if (moon) moon.classList.toggle('hidden', effective === 'dark');
  if (lbl) lbl.textContent = safeMode === 'system' ? 'Auto' : (effective === 'light' ? 'Light' : 'Dark');

  document.querySelectorAll('#profileThemeGroup [data-theme-mode]').forEach((b) => {
    b.classList.toggle('active', b.dataset.themeMode === safeMode);
  });

  if (persist) {
    try { localStorage.setItem(CACHE_KEYS.THEME, safeMode); } catch (_) {}
  }
}

// ---------------- LOCAL CACHE HYDRATION ----------------
function hydrateFromLocalCache() {
  try {
    const savedTheme = localStorage.getItem(CACHE_KEYS.THEME) || 'dark';
    applyThemeMode(savedTheme, false);

    const cachedSettings = JSON.parse(localStorage.getItem(CACHE_KEYS.SETTINGS) || 'null');
    if (cachedSettings && typeof cachedSettings === 'object') {
      state.settings = { ...DEFAULT_SETTINGS, ...cachedSettings };
    }
    const cachedCatalog = JSON.parse(localStorage.getItem(CACHE_KEYS.CATALOG) || 'null');
    if (Array.isArray(cachedCatalog) && cachedCatalog.length > 0) {
      state.menuItems = cachedCatalog.map((m) => normalizeMenuItem(m.id, m, IMG_BASE));
    }
    const cachedDeals = JSON.parse(localStorage.getItem(CACHE_KEYS.DEALS) || 'null');
    if (Array.isArray(cachedDeals)) {
      state.dailyDeals = cachedDeals.map((d) => normalizeDailyDeal(d.id, d));
    }
    const profile = JSON.parse(localStorage.getItem(CACHE_KEYS.PROFILE) || 'null');
    if (profile) {
      state.customerProfile = normalizeCustomerProfile(profile.id || 'guest', profile);
      if (profile.displayName || profile.name) $('custNameInput').value = profile.displayName || profile.name;
      if (profile.phone) $('custPhoneInput').value = profile.phone;
      if (profile.defaultAddress || profile.address) $('custAddressInput').value = profile.defaultAddress || profile.address;
      if (typeof profile.lastLat === 'number') state.deliveryLat = profile.lastLat;
      if (typeof profile.lastLng === 'number') state.deliveryLng = profile.lastLng;
    }
    const addrs = JSON.parse(localStorage.getItem(CACHE_KEYS.ADDRESSES) || '[]');
    if (Array.isArray(addrs)) {
      state.savedAddresses = addrs.map((a) => normalizeCustomerAddress(a.id, a));
      const defAddr = state.savedAddresses.find((a) => a.isDefault) || state.savedAddresses[0];
      if (defAddr && !$('custAddressInput').value) {
        $('custAddressInput').value = defAddr.addressLine;
      }
    }
    const favs = JSON.parse(localStorage.getItem(CACHE_KEYS.FAVORITES) || '[]');
    if (Array.isArray(favs)) state.favorites = favs;
    const orders = JSON.parse(localStorage.getItem(CACHE_KEYS.ORDERS) || '[]');
    if (Array.isArray(orders)) state.myOrders = orders;
    state.notifyEnabled = localStorage.getItem(CACHE_KEYS.NOTIFY_ENABLED) === '1';
  } catch (_) {}
}

function persistCustomerProfile() {
  const nameVal = $('custNameInput')?.value.trim() || state.customerProfile.displayName || '';
  const phoneVal = $('custPhoneInput')?.value.trim() || state.customerProfile.phone || '';
  const addrVal = $('custAddressInput')?.value.trim() || state.customerProfile.defaultAddress || '';
  state.customerProfile = {
    ...state.customerProfile,
    displayName: nameVal || 'Guest Customer',
    phone: phoneVal,
    phoneKey: normalizePhoneKey(phoneVal),
    defaultAddress: addrVal,
    lastLat: state.deliveryLat,
    lastLng: state.deliveryLng
  };
  try {
    localStorage.setItem(CACHE_KEYS.PROFILE, JSON.stringify(state.customerProfile));
    localStorage.setItem(CACHE_KEYS.ADDRESSES, JSON.stringify(state.savedAddresses));
  } catch (_) {}
}

function saveMyOrders() {
  try {
    localStorage.setItem(CACHE_KEYS.ORDERS, JSON.stringify(state.myOrders.slice(0, 40)));
  } catch (_) {}
}

// ---------------- URL QR AUTO-DETECTION ----------------
function applyUrlQuerySelection() {
  try {
    const params = new URLSearchParams(window.location.search);
    const rawTbl = params.get('tableId') || params.get('table');
    const rawMode = params.get('orderType') || params.get('mode');
    const normTbl = normalizeTableId(rawTbl);

    if (normTbl) {
      state.orderMode = 'dine_in';
      state.selectedTableId = normTbl;
      const info = getTableInfo(normTbl);
      showToast(`Table ${info ? info.code : normTbl} auto-selected via QR`);
    } else if (rawMode === 'dine_in' || rawMode === 'takeaway' || rawMode === 'delivery') {
      state.orderMode = rawMode;
    }
  } catch (_) {}
}

// ---------------- DAILY DEAL NOTIFICATIONS ----------------
function updateNotifyUI() {
  const chip = $('btnEnableDealPush');
  const label = $('notifyChipLabel');
  const dot = $('notifyBadgeDot');
  chip.classList.toggle('active', state.notifyEnabled);
  label.textContent = state.notifyEnabled ? 'Deal Alerts On' : 'Get Deal Alerts';
  dot.classList.toggle('hidden', !state.notifyEnabled);
}

async function toggleDealNotifications() {
  if (state.notifyEnabled) {
    state.notifyEnabled = false;
    try { localStorage.setItem(CACHE_KEYS.NOTIFY_ENABLED, '0'); } catch (_) {}
    updateNotifyUI();
    showToast('Daily deal notifications turned off');
    return;
  }
  if ('Notification' in window && Notification.permission === 'default') {
    try { await Notification.requestPermission(); } catch (_) {}
  }
  state.notifyEnabled = true;
  try { localStorage.setItem(CACHE_KEYS.NOTIFY_ENABLED, '1'); } catch (_) {}
  updateNotifyUI();
  showToast('Deal alerts enabled!');
}

function checkAndFireNewDealNotification(alertObj) {
  if (!alertObj || !alertObj.id) return;
  const lastSeen = localStorage.getItem(CACHE_KEYS.LAST_DEAL_ALERT_ID) || '';
  if (lastSeen === alertObj.id) return;
  try { localStorage.setItem(CACHE_KEYS.LAST_DEAL_ALERT_ID, alertObj.id); } catch (_) {}
  if (!state.notifyEnabled) return;

  const title = alertObj.title || 'New Daily Deal — Dera Shanwari';
  const body = alertObj.message || 'Aaj ki nayi deal lag chuki hai! Abhi check karein.';
  showToast(`${title}: ${body}`);

  if ('Notification' in window && Notification.permission === 'granted') {
    if (navigator.serviceWorker && navigator.serviceWorker.controller) {
      navigator.serviceWorker.ready.then((reg) => reg.showNotification(title, { body, tag: alertObj.id })).catch(() => {});
    } else {
      try { new Notification(title, { body, tag: alertObj.id }); } catch (_) {}
    }
  }
}

// ---------------- DYNAMIC COUNTER-PUBLISHED DAILY DEALS & AUTO-SLIDER BANNER ----------------
function getActivePublishedDeals() {
  const nowMs = Date.now();
  return state.dailyDeals
    .filter((d) => isDealActiveNow(d, nowMs))
    .sort((a, b) => (a.displayOrder - b.displayOrder) || Date.parse(b.updatedAt || 0) - Date.parse(a.updatedAt || 0));
}

function addDealToBag(deal) {
  if (!deal) return;
  const key = `deal__${deal.id}`;
  const price = toPkrInt(deal.dealPricePkr);
  const found = state.cart.find((c) => c.key === key);
  if (found) {
    found.qty += 1;
    found.quantity = found.qty;
  } else {
    state.cart.push({
      key,
      itemId: deal.id,
      dealId: deal.id,
      isDeal: true,
      name: deal.title,
      variantId: 'deal',
      variantName: deal.portionDetails || 'Daily Deal',
      unitPrice: price,
      unitPricePkr: price,
      qty: 1,
      quantity: 1
    });
  }
  updateOrderModeAndBagUI();
  showToast(`Added Daily Deal: ${deal.title} (${formatPkr(price)})`);
}

function stopBannerSlider() {
  if (state.bannerSlideTimer) {
    clearInterval(state.bannerSlideTimer);
    state.bannerSlideTimer = null;
  }
}

function startBannerSlider() {
  stopBannerSlider();
  const activeDeals = getActivePublishedDeals();
  if (activeDeals.length <= 1) return;
  state.bannerSlideTimer = setInterval(() => {
    const list = getActivePublishedDeals();
    if (list.length <= 1) { stopBannerSlider(); return; }
    state.bannerSlideIdx = (state.bannerSlideIdx + 1) % list.length;
    renderDailyBannerAndDeals(false);
  }, 6000);
}

function renderDailyBannerAndDeals(restartTimer = true) {
  const s = state.settings;
  $('brandTitleText').textContent = s.name || 'Dera Shanwari';

  const activeDeals = getActivePublishedDeals();
  const bgEl = $('dailyBannerBg');
  const overlayEl = $('dailyBannerOverlay');
  const mediaWrap = $('dailyBannerMedia');
  const mediaImg = $('dailyBannerImg');
  const priceRow = $('dailyBannerPriceRow');
  const orderBtn = $('btnBannerOrderDeal');
  const actionBtnText = $('btnBannerActionText');
  const sliderCtrl = $('bannerSliderControls');
  const sliderDots = $('bannerSliderDots');
  const dealsWrap = $('dailyDealsWrap');
  const strip = $('dailyDealsStrip');

  if (!activeDeals.length) {
    // Clean theme-aware welcome state — NEVER show fake hardcoded deals or fake promo images
    stopBannerSlider();
    $('dailyBannerBadgeText').textContent = 'DERA SHANWARI LIVE MENU';
    $('dailyBannerHeading').textContent = `Welcome to ${s.name || 'Dera Shanwari'}`;
    $('dailyBannerSub').textContent = 'Fresh Peshawari Karahi, Bar B Q & Pizza — Order Dine-In, Takeaway or Delivery directly from our live kitchen.';
    bgEl.style.backgroundImage = 'none';
    overlayEl.classList.remove('has-deal-img');
    mediaImg.removeAttribute('src');
    mediaWrap.classList.add('hidden');
    priceRow.classList.add('hidden');
    priceRow.innerHTML = '';
    orderBtn.classList.add('hidden');
    orderBtn.dataset.dealId = '';
    actionBtnText.textContent = 'Browse Full Menu';
    sliderCtrl.classList.add('hidden');
    sliderDots.innerHTML = '';
    dealsWrap.classList.add('hidden');
    strip.innerHTML = '';
    return;
  }

  if (state.bannerSlideIdx >= activeDeals.length) state.bannerSlideIdx = 0;
  const deal = activeDeals[state.bannerSlideIdx];

  $('dailyBannerBadgeText').textContent = activeDeals.length > 1
    ? `DAILY DEAL ${state.bannerSlideIdx + 1} / ${activeDeals.length}`
    : 'ACTIVE DAILY DEAL';
  $('dailyBannerHeading').textContent = deal.title;

  const itemsText = deal.includedItems.length
    ? deal.includedItems.map((i) => `${i.quantity}x ${i.name}${i.variantName ? ` (${i.variantName})` : ''}`).join(' • ')
    : deal.portionDetails;
  $('dailyBannerSub').textContent = [deal.description, itemsText].filter(Boolean).join(' — ') || 'Limited-time offer published by Dera Shanwari Counter.';

  if (deal.imageUrl) {
    bgEl.style.backgroundImage = `url("${encodeURI(deal.imageUrl)}")`;
    mediaImg.src = deal.imageUrl;
    mediaImg.alt = deal.title;
    mediaWrap.classList.remove('hidden');
    overlayEl.classList.add('has-deal-img');
  } else {
    bgEl.style.backgroundImage = 'none';
    mediaWrap.classList.add('hidden');
    overlayEl.classList.remove('has-deal-img');
  }

  const saveHtml = deal.savingsPkr > 0
    ? `<span class="banner-orig-price">${formatPkr(deal.originalPricePkr)}</span><span class="banner-save-pill">Save ${formatPkr(deal.savingsPkr)}</span>`
    : '';
  const stockHtml = deal.availableStock !== null
    ? `<span class="muted-caption">(${deal.availableStock} left)</span>`
    : '';
  priceRow.innerHTML = `<span class="banner-deal-price">${formatPkr(deal.dealPricePkr)}</span>${saveHtml}${stockHtml}`;
  priceRow.classList.remove('hidden');

  orderBtn.classList.remove('hidden');
  orderBtn.dataset.dealId = deal.id;
  actionBtnText.textContent = 'Explore Deals';

  if (activeDeals.length > 1) {
    sliderCtrl.classList.remove('hidden');
    sliderDots.innerHTML = activeDeals.map((d, i) => `
      <button type="button" class="slider-dot ${i === state.bannerSlideIdx ? 'active' : ''}" data-slide-idx="${i}" aria-label="View deal ${i + 1}: ${esc(d.title)}"></button>
    `).join('');
    if (restartTimer) startBannerSlider();
  } else {
    sliderCtrl.classList.add('hidden');
    stopBannerSlider();
  }

  // Horizontal Daily Deals Strip (strictly active Counter-published deals)
  dealsWrap.classList.remove('hidden');
  $('dailyDealsCountLabel').textContent = `${activeDeals.length} Active Deal${activeDeals.length === 1 ? '' : 's'}`;
  strip.innerHTML = activeDeals.map((d) => `
    <article class="deal-pill-card">
      ${d.imageUrl ? `<img class="deal-pill-thumb" src="${esc(d.imageUrl)}" alt="${esc(d.title)}" loading="lazy" />` : ''}
      <div class="deal-pill-info">
        <span class="deal-tag">${d.savingsPkr > 0 ? `SAVE ${formatPkr(d.savingsPkr)}` : 'DAILY DEAL'}</span>
        <h4 class="deal-pill-title">${esc(d.title)}</h4>
        <p class="deal-pill-desc">${esc(d.description || d.portionDetails || 'Special Counter Deal')}</p>
        <div class="deal-pill-price">
          ${formatPkr(d.dealPricePkr)}
          ${d.savingsPkr > 0 ? `<span class="banner-orig-price" style="font-size:11px;margin-left:4px;">${formatPkr(d.originalPricePkr)}</span>` : ''}
        </div>
      </div>
      <button type="button" class="btn-solid primary sm" data-order-deal-id="${esc(d.id)}">
        <span>Order</span>
      </button>
    </article>`).join('');
}

// ---------------- RENDER CATEGORIES & MENU ----------------
function renderCategories() {
  const seen = new Set(['All Menu']);
  const cats = ['All Menu'];
  state.menuItems.forEach((m) => {
    if (m.available !== false && m.onlineVisible !== false && m.categoryName && !seen.has(m.categoryName)) {
      seen.add(m.categoryName);
      cats.push(m.categoryName);
    }
  });
  $('categoryStrip').innerHTML = cats.map((c) => `
    <button type="button" class="cat-chip ${state.selectedCategory === c && !state.onlyFavorites ? 'active' : ''}" data-cat="${esc(c)}">
      ${esc(c)}
    </button>`).join('');
}

function getItemQtyInBag(itemId) {
  return state.cart.filter((c) => c.itemId === itemId).reduce((sum, c) => sum + c.qty, 0);
}

function openPortionSelectionModal(item) {
  if (!item) return;
  const options = resolveMenuVariants(item);
  $('variantItemTitle').textContent = item.name;
  $('variantItemSub').textContent = options.length > 1
    ? `${item.categoryName} • Select any portion / size independently`
    : `${item.categoryName} • Confirm item option`;

  $('variantOptionsList').innerHTML = options.map((opt) => `
    <button type="button" class="variant-row-btn" data-var-id="${esc(opt.variantId)}" data-item-id="${esc(item.id)}" ${opt.available === false ? 'disabled' : ''}>
      <div>
        <span>${esc(opt.name)}</span>
        ${opt.available === false ? '<span class="var-sub">Currently Unavailable</span>' : '<span class="var-sub">Tap to add to bag</span>'}
      </div>
      <span class="var-price">${formatPkr(opt.pricePkr)}</span>
    </button>`).join('');
  $('modalVariants').classList.remove('hidden');
}

function renderMenuGrid() {
  const q = state.searchQuery.trim().toLowerCase();
  const favSet = new Set(state.favorites);
  $('favCountText').textContent = String(favSet.size);
  $('btnFilterFavorites').classList.toggle('active', state.onlyFavorites);

  const filtered = state.menuItems.filter((item) => {
    if (item.available === false || item.onlineVisible === false) return false;
    if (state.onlyFavorites && !favSet.has(item.id)) return false;
    if (!state.onlyFavorites && state.selectedCategory !== 'All Menu' && item.categoryName !== state.selectedCategory) return false;
    if (!q) return true;
    return item.name.toLowerCase().includes(q) || item.categoryName.toLowerCase().includes(q);
  });

  $('menuSectionTitle').textContent = state.onlyFavorites ? 'Saved Favorites' : state.selectedCategory;
  $('menuResultCount').textContent = `${filtered.length} dish${filtered.length === 1 ? '' : 'es'}`;

  const grid = $('menuGrid');
  const empty = $('emptyMenuState');
  if (!filtered.length) {
    grid.innerHTML = '';
    empty.classList.remove('hidden');
    return;
  }
  empty.classList.add('hidden');

  const fallbackSvg = `<svg class="dish-placeholder-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M3 15h18"/><path d="M5 15a7 7 0 0 1 14 0"/><path d="M12 5v3"/><path d="M4 19h16"/></svg>`;

  grid.innerHTML = filtered.map((item, idx) => {
    const qty = getItemQtyInBag(item.id);
    const isFav = favSet.has(item.id);
    const options = resolveMenuVariants(item);
    const hasMultiVar = options.length > 1;
    const minPrice = Math.min(...options.map((o) => o.pricePkr));
    const maxPrice = Math.max(...options.map((o) => o.pricePkr));
    const priceLabel = hasMultiVar && minPrice !== maxPrice
      ? `${formatPkr(minPrice)} – ${formatPkr(maxPrice)}`
      : formatPkr(minPrice);
    const delay = Math.min(idx * 18, 240);

    const mediaHtml = item.imageUrl
      ? `<img src="${esc(item.imageUrl)}" alt="${esc(item.name)}" loading="lazy" onerror="this.outerHTML='${fallbackSvg.replace(/"/g, '&quot;')}'" />`
      : fallbackSvg;

    const actionBtn = qty > 0 && !hasMultiVar
      ? `<div class="qty-stepper">
          <button type="button" class="step-btn" data-dec-id="${esc(item.id)}" aria-label="Decrease">−</button>
          <span class="step-num">${qty}</span>
          <button type="button" class="step-btn" data-inc-id="${esc(item.id)}" aria-label="Increase">+</button>
        </div>`
      : `<button type="button" class="btn-plus" data-add-id="${esc(item.id)}" aria-label="${hasMultiVar ? 'Choose size' : 'Add to bag'}">
          <svg class="ic-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
        </button>`;

    const sizesTag = hasMultiVar
      ? options.map((o) => o.name).slice(0, 3).join(' / ')
      : '';

    return `
      <article class="dish-card ${qty > 0 ? 'in-bag' : ''}" style="animation-delay:${delay}ms">
        <div class="dish-media" data-open-item="${esc(item.id)}">
          ${mediaHtml}
          <button type="button" class="fav-heart-btn ${isFav ? 'saved' : ''}" data-fav-id="${esc(item.id)}" aria-label="Save Favorite">
            <svg class="ic-xs" viewBox="0 0 24 24" fill="${isFav ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="2"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/></svg>
          </button>
          ${qty > 0 ? `<span class="qty-badge-top">${qty}x</span>` : ''}
          ${hasMultiVar ? `<span class="variant-tag-bottom">${esc(sizesTag)}</span>` : ''}
        </div>
        <div class="dish-body">
          <div data-open-item="${esc(item.id)}">
            <h4 class="dish-title">${esc(item.name)}</h4>
            <p class="dish-cat">${esc(item.categoryName)}</p>
          </div>
          <div class="dish-bottom">
            <span class="dish-price">${priceLabel}</span>
            ${actionBtn}
          </div>
        </div>
      </article>`;
  }).join('');
}

// ---------------- BAG, PRICE VALIDATION & ORDER MODE ----------------
function addItemToBag(item, variant = null) {
  const options = resolveMenuVariants(item);
  const chosen = variant || options[0];
  const variantId = chosen ? chosen.variantId : 'default';
  const variantName = chosen && (options.length > 1 || chosen.name !== 'Standard') ? chosen.name : '';
  const price = toPkrInt(chosen ? chosen.pricePkr : item.pricePkr);
  const key = `${item.id}__${variantId}`;

  const found = state.cart.find((c) => c.key === key);
  if (found) {
    found.qty += 1;
    found.quantity = found.qty;
  } else {
    state.cart.push({
      key,
      itemId: item.id,
      name: item.name,
      variantId,
      variantName,
      unitPrice: price,
      unitPricePkr: price,
      qty: 1,
      quantity: 1
    });
  }
  renderMenuGrid();
  updateOrderModeAndBagUI();
  showToast(`Added ${item.name}${variantName ? ' (' + variantName + ')' : ''} — ${formatPkr(price)}`);
}

function getBagSummary() {
  const catalogMap = new Map(state.menuItems.map((m) => [m.id, m]));
  const dealsMap = new Map(state.dailyDeals.map((d) => [d.id, d]));
  const count = state.cart.reduce((s, c) => s + c.qty, 0);
  const totals = computeOrderTotals({
    items: state.cart.map((c) => ({
      itemId: c.itemId,
      name: c.name,
      variantId: c.variantId || '',
      variantName: c.variantName || '',
      unitPricePkr: c.unitPricePkr ?? c.unitPrice,
      quantity: c.qty,
      isDeal: Boolean(c.isDeal),
      dealId: c.dealId || ''
    })),
    deliveryFeePkr: state.orderMode === 'delivery' && count > 0 ? toPkrInt(state.settings.defaultDeliveryFeePkr || 150) : 0,
    taxPercent: Number(state.settings.taxPercent || 0),
    catalogMap,
    dealsMap
  });
  return { count, ...totals, grandTotal: totals.totalPkr };
}

function updateOrderModeAndBagUI() {
  document.querySelectorAll('#bottomModeDock .mode-tab').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.mode === state.orderMode);
  });

  const isDineIn = state.orderMode === 'dine_in';
  $('dineInQuickBar').classList.toggle('hidden', !isDineIn);
  if (isDineIn) {
    const info = getTableInfo(state.selectedTableId);
    $('activeTableSummary').textContent = info
      ? `${info.code} (${info.zone}) • ${state.guestCount} Guests`
      : 'Dine-In: Tap Select Table or Scan QR';
  }

  const { count, subtotalPkr, deliveryFeePkr, grandTotal } = getBagSummary();
  $('floatingBagBar').classList.toggle('hidden', count === 0);
  $('bagCountPill').textContent = `${count} Item${count === 1 ? '' : 's'}`;
  $('bagTotalText').textContent = formatPkr(grandTotal);

  document.querySelectorAll('#modalOrderTypeGroup .pill-choice').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.modalMode === state.orderMode);
  });
  $('dineInFieldsBox').classList.toggle('hidden', state.orderMode !== 'dine_in');
  $('deliveryFieldsBox').classList.toggle('hidden', state.orderMode !== 'delivery');
  $('summaryDeliveryRow').classList.toggle('hidden', state.orderMode !== 'delivery');

  $('summarySubtotal').textContent = formatPkr(subtotalPkr);
  $('summaryDeliveryFee').textContent = formatPkr(deliveryFeePkr);
  $('summaryGrandTotal').textContent = formatPkr(grandTotal);

  renderTableButtons($('tableGridSelector'));
  renderBagRows();
}

function renderBagRows() {
  const box = $('bagItemsList');
  if (!state.cart.length) {
    box.innerHTML = `<p class="muted-caption" style="text-align:center;padding:14px 0;">Your bag is empty.</p>`;
    return;
  }
  box.innerHTML = state.cart.map((row, idx) => `
    <div class="bag-row">
      <div>
        <div class="bag-row-title">${esc(row.name)}</div>
        <div class="bag-row-sub">${row.variantName ? esc(row.variantName) + ' • ' : ''}${formatPkr(row.unitPrice)} each</div>
      </div>
      <div class="qty-stepper">
        <button type="button" class="step-btn" data-bag-dec="${idx}">−</button>
        <span class="step-num">${row.qty}</span>
        <button type="button" class="step-btn" data-bag-inc="${idx}">+</button>
      </div>
    </div>`).join('');
}

function renderTableButtons(container) {
  if (!container) return;
  container.innerHTML = getActiveTables().map((t) => {
    const remote = state.tablesMap[t.id];
    const isBusy = remote && remote.status === 'occupied';
    const isSelected = state.selectedTableId === t.id;
    return `
      <button type="button" class="table-btn ${isBusy ? 'busy' : ''} ${isSelected ? 'selected' : ''}" data-pick-table="${esc(t.id)}">
        <strong>${esc(t.code)}</strong>
        <span>${isBusy ? 'Active' : 'Free'}</span>
      </button>`;
  }).join('');
}

// ---------------- QR CODE CAMERA SCANNER ----------------
async function openQrScanner() {
  $('modalQrScanner').classList.remove('hidden');
  const statusEl = $('qrScannerStatus');
  const video = $('qrVideoEl');

  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    statusEl.textContent = 'Camera unavailable in this browser. Enter Table Code below (e.g. T1).';
    return;
  }
  try {
    statusEl.textContent = 'Starting camera... Point at Table QR code';
    const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
    state.qrStream = stream;
    video.srcObject = stream;
    await video.play();

    if ('BarcodeDetector' in window) {
      const detector = new window.BarcodeDetector({ formats: ['qr_code'] });
      statusEl.textContent = 'Scanning for Table QR Code...';
      state.qrScanTimer = setInterval(async () => {
        try {
          const codes = await detector.detect(video);
          if (codes && codes.length > 0) handleScannedQrPayload(codes[0].rawValue);
        } catch (_) {}
      }, 350);
    } else {
      statusEl.textContent = 'Use your phone camera or enter Table Code below.';
    }
  } catch (_) {
    statusEl.textContent = 'Camera permission denied. Enter Table Code below.';
  }
}

function stopQrScanner() {
  if (state.qrScanTimer) { clearInterval(state.qrScanTimer); state.qrScanTimer = null; }
  if (state.qrStream) { state.qrStream.getTracks().forEach((tr) => tr.stop()); state.qrStream = null; }
  $('modalQrScanner').classList.add('hidden');
}

function handleScannedQrPayload(rawValue) {
  let extracted = rawValue;
  try {
    if (rawValue.includes('http')) {
      const u = new URL(rawValue);
      extracted = u.searchParams.get('tableId') || u.searchParams.get('table') || rawValue;
    }
  } catch (_) {}

  const norm = normalizeTableId(extracted);
  if (!norm) { showToast('Invalid Table QR Code', true); return; }

  stopQrScanner();
  $('modalTablePicker').classList.add('hidden');
  state.orderMode = 'dine_in';
  state.selectedTableId = norm;
  updateOrderModeAndBagUI();
  const info = getTableInfo(norm);
  showToast(`Table ${info ? info.code : norm} selected!`);
}

// ---------------- WHATSAPP ORDER BUILDER ----------------
function sendWhatsAppOrder() {
  const { count, subtotalPkr, deliveryFeePkr, grandTotal } = getBagSummary();
  const name = $('custNameInput').value.trim() || 'Guest Customer';
  const phone = $('custPhoneInput').value.trim() || '';
  const address = $('custAddressInput').value.trim() || '';
  const note = $('orderNoteInput').value.trim() || '';
  persistCustomerProfile();

  const refNum = 'DS-' + String(Date.now()).slice(-5);
  const modeLabel = state.orderMode === 'dine_in' ? 'DINE-IN' : state.orderMode === 'takeaway' ? 'TAKEAWAY' : 'DELIVERY';
  const tbl = getTableInfo(state.selectedTableId);

  const lines = ['*DERA SHANWARI ORDER*', `Order Ref: #${refNum}`, `Order Type: ${modeLabel}`, `Customer: ${name}`];
  if (phone) lines.push(`Phone: ${phone}`);
  if (state.orderMode === 'dine_in' && tbl) lines.push(`Table: ${tbl.code} (${state.guestCount} Guests)`);
  if (state.orderMode === 'delivery' && address) lines.push(`Address: ${address}`);

  if (count > 0) {
    lines.push('', '*Items:*');
    state.cart.forEach((c) => {
      const vPart = c.variantName ? ` (${c.variantName})` : '';
      lines.push(`- ${c.qty}x ${c.name}${vPart} = Rs ${c.qty * c.unitPrice}`);
    });
    lines.push('', `Subtotal: Rs ${subtotalPkr}`);
    if (deliveryFeePkr > 0) lines.push(`Delivery Fee: Rs ${deliveryFeePkr}`);
    lines.push(`*Total Payable: Rs ${grandTotal}*`);
    lines.push(`Payment: ${state.paymentMethod}`);
  } else {
    lines.push('', 'Assalam-o-Alaikum, I want to place an order.');
  }
  if (note) lines.push(`Note: ${note}`);

  if (count > 0) {
    state.myOrders.unshift({
      id: `wa_${Date.now()}`,
      orderNumber: refNum,
      orderType: state.orderMode,
      tableLabel: tbl ? `${tbl.code} (${state.guestCount}G)` : '',
      customerName: name,
      customerPhone: phone,
      deliveryAddress: address,
      paymentMethod: `${state.paymentMethod} (WhatsApp)`,
      items: state.cart.map((c) => ({ ...c, quantity: c.qty })),
      totalPkr: grandTotal,
      status: 'new',
      syncState: 'local_only',
      createdAt: new Date().toISOString()
    });
    saveMyOrders();
    updateTrackerBadge();
  }

  const waNumber = state.settings.whatsappIntl || DEFAULT_SETTINGS.whatsappIntl;
  window.open(`https://wa.me/${waNumber}?text=${encodeURIComponent(lines.join('\n'))}`, '_blank', 'noopener');
}

// ---------------- SUBMIT LIVE ORDER (REVALIDATED PRICES + TOKEN TRACKING + INDEXEDDB QUEUE) ----------------
async function submitLiveOrder(btnEl) {
  const summary = getBagSummary();
  if (!summary.count) { showToast('Please add at least one dish first', true); return; }

  // Prevent stale local menu prices from silently overriding server catalog prices
  if (summary.priceChanges.length > 0) {
    summary.items.forEach((validated) => {
      const c = state.cart.find((x) => x.itemId === validated.itemId && (x.variantName || '') === (validated.variantName || ''));
      if (c) { c.unitPrice = validated.unitPricePkr; c.unitPricePkr = validated.unitPricePkr; }
    });
    updateOrderModeAndBagUI();
    showToast('Menu prices updated to latest live rates. Please review total and tap Place Live Order again.', true);
    return;
  }

  if (state.orderMode === 'dine_in' && !state.selectedTableId) {
    showToast('Please select a Table or scan Table QR first', true);
    $('modalTablePicker').classList.remove('hidden');
    renderTableButtons($('tablePickerGrid'));
    return;
  }

  const name = $('custNameInput').value.trim();
  const phone = $('custPhoneInput').value.trim();
  const address = $('custAddressInput').value.trim();
  const note = $('orderNoteInput').value.trim();
  const tidVal = $('tidInput').value.trim();

  if (state.orderMode !== 'dine_in' && (!name || !phone)) {
    showToast('Please enter your Name & Phone Number', true);
    return;
  }
  if (state.orderMode === 'delivery' && !address) {
    showToast('Please enter Delivery Address or use Live GPS Pin', true);
    return;
  }
  if ((state.paymentMethod === 'EasyPaisa' || state.paymentMethod === 'JazzCash') && !tidVal && !state.proofFile) {
    showToast('Enter Transaction ID (TID) or attach payment screenshot for online payment review.', true);
    return;
  }

  await withActionLock('cust_submit_order', btnEl, async () => {
    persistCustomerProfile();

    const nowIso = new Date().toISOString();
    const idempotencyKey = generateIdempotencyKey('web_ord');
    const trackingToken = generateTrackingToken();
    const orderId = `ord_web_${Date.now()}_${trackingToken.slice(0, 8)}`;
    const orderNumber = 'WEB-' + String(Math.floor(1000 + Math.random() * 9000));
    const tbl = getTableInfo(state.selectedTableId);

    // Upload payment proof to private Firebase Storage if online & file provided
    let paymentProofPath = '';
    if (state.proofFile && fbStorage && navigator.onLine) {
      try {
        const ext = (state.proofFile.name.split('.').pop() || 'jpg').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 6);
        paymentProofPath = `paymentProofs/${orderId}/${trackingToken}/proof.${ext}`;
        await uploadBytes(storageRef(fbStorage, paymentProofPath), state.proofFile, { contentType: state.proofFile.type });
      } catch (err) {
        console.warn('Private Storage proof upload fallback:', err);
        paymentProofPath = '';
      }
    }

    const isOnlinePay = state.paymentMethod === 'EasyPaisa' || state.paymentMethod === 'JazzCash';

    // SECURITY: Customer ALWAYS creates orders with status:'new', paymentStatus:'unpaid', paidPkr:0.
    // Online payment proofs enter `pending_review` until authorized Counter/Admin verifies!
    const orderDoc = {
      id: orderId,
      orderNumber,
      channel: 'customer_web',
      orderType: state.orderMode,
      status: 'new',
      paymentStatus: 'unpaid',
      paymentMethod: state.paymentMethod,
      paymentVerificationStatus: isOnlinePay ? 'pending_review' : 'not_required',
      cashHandoverStatus: 'not_applicable',
      tableId: state.orderMode === 'dine_in' ? state.selectedTableId : '',
      tableLabel: state.orderMode === 'dine_in' && tbl ? tbl.label : '',
      guestCount: state.orderMode === 'dine_in' ? state.guestCount : 1,
      customerName: name || (tbl ? `Guest (${tbl.code})` : 'Walk-in'),
      customerPhone: phone,
      customerPhoneKey: normalizePhoneKey(phone),
      createdByUid: state.authUser?.uid || '',
      createdByRole: 'customer',
      deliveryAddress: state.orderMode === 'delivery' ? address : '',
      deliveryLat: state.orderMode === 'delivery' ? state.deliveryLat : null,
      deliveryLng: state.orderMode === 'delivery' ? state.deliveryLng : null,
      items: summary.items,
      subtotalPkr: summary.subtotalPkr,
      deliveryFeePkr: summary.deliveryFeePkr,
      discountPkr: summary.discountPkr,
      taxPkr: summary.taxPkr,
      totalPkr: summary.totalPkr,
      paidPkr: 0,
      balancePkr: summary.totalPkr,
      transactionId: tidVal,
      paymentProofPath,
      // Only attach compressed inline fallback if Storage upload failed (<=180KB)
      paymentProofDataUrl: !paymentProofPath && state.proofDataUrl ? state.proofDataUrl.slice(0, 180000) : '',
      note,
      trackingToken,
      idempotencyKey,
      version: 1,
      schemaVersion: SCHEMA_VERSION,
      clientCreatedAt: nowIso
    };

    const trackingDoc = {
      trackingToken,
      orderId,
      orderNumber,
      orderType: state.orderMode,
      status: 'new',
      paymentStatus: 'unpaid',
      tableLabel: orderDoc.tableLabel,
      totalPkr: summary.totalPkr,
      paymentMethod: state.paymentMethod,
      items: summary.items.map((i) => ({ name: i.name, variantName: i.variantName, quantity: i.quantity })),
      clientCreatedAt: nowIso
    };

    let syncState = 'synced';
    if (!navigator.onLine || !fbDb) {
      syncState = 'pending_sync';
    } else {
      try {
        await writeCustomerOrderToFirestore(orderDoc, trackingDoc);
      } catch (err) {
        console.warn('Live submit failed/ambiguous; queueing durably in IndexedDB:', err);
        syncState = 'pending_sync';
      }
    }

    if (syncState !== 'synced') {
      await offlineQueue.enqueue({
        idempotencyKey,
        type: 'CREATE_CUSTOMER_ORDER',
        entityId: orderId,
        payload: { orderDoc, trackingDoc },
        initialStatus: 'pending_sync'
      });
    }

    state.myOrders.unshift({
      ...orderDoc,
      createdAt: nowIso,
      syncState,
      pendingSync: syncState !== 'synced'
    });
    saveMyOrders();
    subscribeToMyOrdersTracking();

    state.cart = [];
    state.proofFile = null;
    state.proofDataUrl = '';
    $('tidInput').value = '';
    $('orderNoteInput').value = '';
    $('proofPreviewWrap').classList.add('hidden');
    $('modalBag').classList.add('hidden');

    renderMenuGrid();
    updateOrderModeAndBagUI();
    updateTrackerBadge();
    renderTrackerModal();
    $('modalTracker').classList.remove('hidden');

    showToast(
      syncState === 'synced'
        ? `Order #${orderNumber} confirmed by Dera Shanwari Kitchen!`
        : `Offline: Order #${orderNumber} queued durably. Will sync automatically when online.`,
      syncState !== 'synced'
    );
  });
}

// ---------------- 5-STAGE LIVE TRACKER ----------------
const TRACK_STAGES = [
  { key: 'new', label: 'Received' },
  { key: 'preparing', label: 'Cooking' },
  { key: 'ready', label: 'Ready' },
  { key: 'dispatched', label: 'On Way' },
  { key: 'completed', label: 'Done' }
];

function getStageIndex(status) {
  const s = normalizeOrderStatus(status);
  if (s === 'completed' || s === 'delivered') return 4;
  if (s === 'dispatched') return 3;
  if (s === 'ready') return 2;
  if (s === 'preparing') return 1;
  return 0;
}

function updateTrackerBadge() {
  const activeCount = state.myOrders.filter((o) => {
    const key = o.trackingToken || o.id;
    const st = normalizeOrderStatus(state.liveTrackingMap[key]?.status || o.status);
    return st !== 'completed' && st !== 'cancelled';
  }).length;
  const badge = $('activeOrderBadge');
  badge.textContent = String(activeCount);
  badge.classList.toggle('hidden', activeCount === 0);
}

function renderTrackerModal() {
  const container = $('trackerOrdersList');
  if (!state.myOrders.length) {
    container.innerHTML = `
      <div class="empty-box">
        <svg class="ic-lg muted-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>
        <h4>No recent orders yet</h4>
        <p>Your live orders and kitchen status will appear here.</p>
      </div>`;
    return;
  }

  const checkSvg = `<svg class="ic-xs" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6"><polyline points="20 6 9 17 4 12"/></svg>`;

  container.innerHTML = state.myOrders.map((ord) => {
    const trackKey = ord.trackingToken || ord.id;
    const live = state.liveTrackingMap[trackKey] || {};
    const status = normalizeOrderStatus(live.status || ord.status);
    const stageIdx = getStageIndex(status);
    const isCompleted = stageIdx === 4;
    const riderText = live.riderName ? ` • Rider: ${live.riderName}` : '';
    const itemsStr = (ord.items || []).map((i) => `${i.quantity ?? i.qty}x ${i.name}${i.variantName ? ' (' + i.variantName + ')' : ''}`).join(', ');
    const syncState = ord.syncState || (ord.pendingSync ? 'pending_sync' : 'synced');

    const nodesHtml = TRACK_STAGES.map((st, i) => {
      const cls = i < stageIdx ? 'done' : i === stageIdx ? 'current' : '';
      return `
        <div class="track-node ${cls}">
          <div class="node-dot">${i <= stageIdx ? checkSvg : (i + 1)}</div>
          <span class="node-label">${esc(st.label)}</span>
        </div>`;
    }).join('');

    return `
      <article class="tracker-card">
        <div class="tracker-card-top">
          <div>
            <div class="tracker-id">#${esc(ord.orderNumber)} • ${formatPkr(ord.totalPkr)}</div>
            <div class="muted-caption">${esc(String(ord.orderType || '').toUpperCase())} ${ord.tableLabel ? '• ' + esc(ord.tableLabel) : ''}${esc(riderText)}</div>
          </div>
          <div style="display:flex;gap:6px;align-items:center;">
            ${renderSyncStateBadge(syncState)}
            <span class="status-chip ${isCompleted ? 'done' : ''}">${esc(status.toUpperCase())}</span>
          </div>
        </div>

        <div class="stepper-track">${nodesHtml}</div>
        <p class="tracker-items-text">${esc(itemsStr)}</p>

        <div class="tracker-actions">
          <button type="button" class="btn-solid glass sm" data-reorder-id="${esc(ord.id)}">Reorder</button>
          <a href="tel:${esc(state.settings.phoneDial)}" class="btn-solid call-btn sm">Call Kitchen</a>
          ${isCompleted ? `<button type="button" class="btn-solid primary sm" data-rate-id="${esc(ord.id)}" data-rate-num="${esc(ord.orderNumber)}">Rate Order</button>` : ''}
        </div>
      </article>`;
  }).join('');
}

// ---------------- LIVE FIRESTORE SUBSCRIPTIONS ----------------
const trackingUnsubs = new Map();

function subscribeToMyOrdersTracking() {
  if (!fbDb) return;
  state.myOrders.slice(0, 10).forEach((ord) => {
    const trackKey = ord.trackingToken || ord.id;
    if (!trackKey || String(ord.id).startsWith('wa_') || trackingUnsubs.has(trackKey)) return;
    const unsub = onSnapshot(
      doc(fbDb, 'publicOrderTracking', trackKey),
      (snap) => {
        if (!snap.exists()) return;
        state.liveTrackingMap[trackKey] = snap.data();
        updateTrackerBadge();
        if (!$('modalTracker').classList.contains('hidden')) renderTrackerModal();
      },
      (err) => console.warn('Tracking listener warning:', err.message)
    );
    trackingUnsubs.set(trackKey, unsub);
  });
}

// ---------------- CUSTOMER PROFILE, SAVED ADDRESSES, LIVE GPS & ACCOUNT MANAGEMENT ----------------
function updateLiveLocationUi() {
  const active = Boolean(state.liveLocationActive);
  const dot = $('profileLiveGpsDot');
  const openBtn = $('btnOpenProfile');
  if (dot) dot.classList.toggle('hidden', !active);
  if (openBtn) openBtn.classList.toggle('profile-live', active);

  const stat = $('profLiveLocStatVal');
  if (stat) stat.textContent = active ? 'LIVE ON' : 'OFF';

  const box = $('liveGpsStatusBox');
  const title = $('liveGpsTitle');
  const btn = $('btnToggleLiveLocation');
  if (box) box.classList.toggle('active', active);
  if (title) title.textContent = active ? 'Live Location Sharing: ACTIVE (ON)' : 'Live Location Sharing: OFF';
  if (btn) {
    btn.textContent = active ? 'Turn OFF' : 'Turn ON';
    btn.classList.toggle('danger', active);
    btn.classList.toggle('primary', !active);
  }
}

function renderSavedAddresses() {
  const container = $('savedAddressesList');
  if (!container) return;
  const countEl = $('profSavedAddrCount');
  if (countEl) countEl.textContent = String(state.savedAddresses.length);

  if (!state.savedAddresses.length) {
    container.innerHTML = `<p class="muted-caption">No saved addresses yet. Add Home or Office below for 1-tap checkout.</p>`;
    return;
  }

  container.innerHTML = state.savedAddresses.map((addr) => {
    const mapHref = (typeof addr.lat === 'number' && typeof addr.lng === 'number')
      ? `<a href="https://maps.google.com/?q=${addr.lat},${addr.lng}" target="_blank" rel="noopener" class="inline-link-btn" style="font-size:11px;">Map Pin</a>`
      : '';
    return `
      <div class="addr-item-card ${addr.isDefault ? 'is-default' : ''}">
        <div style="min-width:0;flex:1;">
          <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
            <strong style="font-size:13px;">${esc(addr.label)}</strong>
            ${addr.isDefault ? '<span class="deal-tag" style="margin:0;">DEFAULT</span>' : ''}
            ${mapHref}
          </div>
          <p class="muted-caption" style="margin-top:3px;">${esc(addr.addressLine)}${addr.landmark ? ' • ' + esc(addr.landmark) : ''}</p>
        </div>
        <div style="display:flex;gap:4px;flex-shrink:0;">
          ${!addr.isDefault ? `<button type="button" class="btn-solid glass sm" data-addr-default="${esc(addr.id)}">Default</button>` : ''}
          <button type="button" class="btn-solid danger sm" data-addr-del="${esc(addr.id)}" aria-label="Delete address">&times;</button>
        </div>
      </div>`;
  }).join('');
}

function renderCustomerProfileModal() {
  const p = state.customerProfile;
  const u = state.authUser;
  const displayName = u?.displayName || p.displayName || $('custNameInput').value.trim() || 'Guest Customer';
  const email = u?.email || p.email || '';
  const phone = p.phone || $('custPhoneInput').value.trim() || '';

  $('profDisplayNameHeading').textContent = displayName;
  $('profEmailText').textContent = email ? email : 'Guest mode — Sign in with Google to sync profile';
  const createdStr = p.createdAt ? `Member since ${new Date(p.createdAt).toLocaleDateString()}` : '';
  $('profCreatedDateText').textContent = createdStr;

  const avatarBox = $('profAvatarBox');
  const photo = u?.photoURL || p.photoUrl || '';
  if (photo) {
    avatarBox.innerHTML = `<img src="${esc(photo)}" alt="${esc(displayName)}" />`;
  } else {
    const initials = displayName.split(/\s+/).map((w) => w[0] || '').join('').slice(0, 2).toUpperCase() || 'DS';
    avatarBox.textContent = initials;
  }

  $('btnGoogleSignInCust').classList.toggle('hidden', Boolean(u));
  $('signedInAccountActions').classList.toggle('hidden', !u);

  // Server-trusted completed orders count (read-only)
  const localCompleted = state.myOrders.filter((o) => normalizeOrderStatus(state.liveTrackingMap[o.trackingToken || o.id]?.status || o.status) === 'completed').length;
  $('profCompletedOrdersVal').textContent = String(Math.max(p.completedOrderCount || 0, localCompleted));

  $('profNameInput').value = displayName === 'Guest Customer' ? '' : displayName;
  $('profPhoneInput').value = phone;

  const lat = state.deliveryLat ?? p.lastLat;
  const lng = state.deliveryLng ?? p.lastLng;
  const coordsEl = $('profPinnedCoordsText');
  const mapLink = $('profMapLink');
  if (typeof lat === 'number' && typeof lng === 'number') {
    coordsEl.textContent = `Pinned GPS: ${lat.toFixed(5)}, ${lng.toFixed(5)}`;
    mapLink.href = `https://maps.google.com/?q=${lat},${lng}`;
    mapLink.classList.remove('hidden');
  } else {
    coordsEl.textContent = 'No GPS location pinned yet.';
    mapLink.classList.add('hidden');
  }

  applyThemeMode(state.themeMode, false);
  updateLiveLocationUi();
  renderSavedAddresses();
}

async function syncCustomerProfileToFirestore() {
  persistCustomerProfile();
  if (!fbDb || !state.authUser) return;
  const uid = state.authUser.uid;
  const p = state.customerProfile;
  const safePatch = {
    uid,
    displayName: p.displayName || 'Customer',
    phone: p.phone || '',
    phoneKey: normalizePhoneKey(p.phone),
    photoUrl: state.authUser.photoURL || p.photoUrl || '',
    defaultAddressId: p.defaultAddressId || '',
    defaultAddress: p.defaultAddress || '',
    lastLat: typeof state.deliveryLat === 'number' ? state.deliveryLat : null,
    lastLng: typeof state.deliveryLng === 'number' ? state.deliveryLng : null,
    lastLocationAt: (typeof state.deliveryLat === 'number') ? serverTimestamp() : null,
    liveLocationEnabled: Boolean(state.liveLocationActive),
    lastActivityAt: serverTimestamp(),
    updatedAt: serverTimestamp()
  };
  try {
    await setDoc(doc(fbDb, 'users', uid), { ...safePatch, role: 'customer', accountStatus: 'active' }, { merge: true });
    await setDoc(doc(fbDb, 'customers', uid), safePatch, { merge: true });
  } catch (err) {
    console.warn('Profile sync warning:', err.message);
  }
}

async function pinCurrentGpsLocation(silent = false) {
  if (!navigator.geolocation) {
    if (!silent) showToast('GPS is not supported on this browser.', true);
    return null;
  }
  return new Promise((resolve) => {
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        state.deliveryLat = pos.coords.latitude;
        state.deliveryLng = pos.coords.longitude;
        state.customerProfile.lastLat = pos.coords.latitude;
        state.customerProfile.lastLng = pos.coords.longitude;
        persistCustomerProfile();
        renderCustomerProfileModal();
        if (fbDb && state.authUser) await syncCustomerProfileToFirestore();
        if (!silent) showToast(`GPS Pinned (${pos.coords.latitude.toFixed(4)}, ${pos.coords.longitude.toFixed(4)})`);
        resolve({ lat: pos.coords.latitude, lng: pos.coords.longitude, accuracy: pos.coords.accuracy });
      },
      (err) => {
        if (!silent) showToast('GPS permission denied or unavailable: ' + err.message, true);
        resolve(null);
      },
      { enableHighAccuracy: true, timeout: 10000 }
    );
  });
}

async function stopLiveLocationSharing(silent = false) {
  if (state.liveLocationWatchId !== null && navigator.geolocation) {
    try { navigator.geolocation.clearWatch(state.liveLocationWatchId); } catch (_) {}
    state.liveLocationWatchId = null;
  }
  state.liveLocationActive = false;
  state.customerProfile.liveLocationEnabled = false;
  persistCustomerProfile();
  updateLiveLocationUi();

  if (fbDb && state.authUser) {
    const uid = state.authUser.uid;
    try {
      await setDoc(doc(fbDb, 'locationSharingSessions', uid), {
        sessionId: uid,
        uid,
        role: 'customer',
        active: false,
        stoppedAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      }, { merge: true });
      await syncCustomerProfileToFirestore();
    } catch (err) {
      console.warn('Stop live location sync warning:', err.message);
    }
  }
  if (!silent) showToast('Live location sharing stopped immediately.');
}

async function toggleLiveLocationSharing() {
  if (state.liveLocationActive) {
    await stopLiveLocationSharing(false);
    return;
  }
  if (!navigator.geolocation) {
    showToast('GPS is not supported on this browser.', true);
    return;
  }
  state.liveLocationActive = true;
  state.customerProfile.liveLocationEnabled = true;
  updateLiveLocationUi();
  showToast('Live location sharing turned ON (only shared with authorized restaurant staff & assigned Rider).');

  const publishCoord = async (lat, lng, accuracy) => {
    state.deliveryLat = lat;
    state.deliveryLng = lng;
    state.customerProfile.lastLat = lat;
    state.customerProfile.lastLng = lng;
    persistCustomerProfile();
    if (!$('modalCustomerProfile').classList.contains('hidden')) renderCustomerProfileModal();
    if (fbDb && state.authUser) {
      const uid = state.authUser.uid;
      const activeOrd = state.myOrders.find((o) => !['completed', 'cancelled'].includes(normalizeOrderStatus(o.status)));
      try {
        await setDoc(doc(fbDb, 'locationSharingSessions', uid), {
          sessionId: uid,
          uid,
          role: 'customer',
          displayName: state.customerProfile.displayName || state.authUser.displayName || 'Customer',
          phone: state.customerProfile.phone || '',
          orderId: activeOrd?.id || '',
          riderId: activeOrd?.riderId || '',
          active: true,
          lat,
          lng,
          accuracyMeters: Math.round(accuracy || 0),
          startedAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        }, { merge: true });
      } catch (err) {
        console.warn('Live location publish warning:', err.message);
      }
    }
  };

  state.liveLocationWatchId = navigator.geolocation.watchPosition(
    (pos) => publishCoord(pos.coords.latitude, pos.coords.longitude, pos.coords.accuracy),
    (err) => {
      showToast('Live GPS unavailable: ' + err.message, true);
      stopLiveLocationSharing(true);
    },
    { enableHighAccuracy: true, maximumAge: 5000, timeout: 15000 }
  );
}

async function handleCustomerGoogleSignIn() {
  if (!fbAuth || !GoogleAuthProvider || !signInWithPopup) {
    showToast('Google Sign-In requires online Firebase connection.', true);
    return;
  }
  try {
    const provider = new GoogleAuthProvider();
    await signInWithPopup(fbAuth, provider);
    showToast('Signed in with Google!');
  } catch (err) {
    showToast('Google Sign-In cancelled or failed: ' + err.message, true);
  }
}

async function handleCustomerSignOut() {
  await stopLiveLocationSharing(true);
  if (fbAuth && signOut) {
    try { await signOut(fbAuth); } catch (_) {}
  }
  state.authUser = null;
  renderCustomerProfileModal();
  showToast('Signed out from Dera Shanwari.');
}

async function handleDisconnectGoogle() {
  if (!fbAuth || !fbAuth.currentUser) return;
  const ok = await showConfirmDialog({
    title: 'Disconnect Google Sign-In?',
    message: 'You will be signed out of Dera Shanwari on this device. Your Google Account is NOT affected.',
    confirmText: 'Disconnect & Sign Out',
    danger: false
  });
  if (!ok) return;
  await stopLiveLocationSharing(true);
  try {
    if (unlink && fbAuth.currentUser.providerData.length > 1) {
      await unlink(fbAuth.currentUser, 'google.com');
    }
  } catch (_) {}
  await handleCustomerSignOut();
}

async function handleDeleteDeraAppAccount() {
  const ok = await showConfirmDialog({
    title: 'Delete Dera Shanwari App Account?',
    message: 'This deletes ONLY your Dera Shanwari application account, saved addresses, and active location sessions. Your Google Account itself is managed by Google and will NOT be deleted. Financial order records are retained in anonymized form.',
    confirmText: 'Delete App Account',
    danger: true
  });
  if (!ok) return;

  await stopLiveLocationSharing(true);

  if (fbAuth && fbAuth.currentUser) {
    const u = fbAuth.currentUser;
    const uid = u.uid;
    try {
      if (fbDb) {
        await setDoc(doc(fbDb, 'users', uid), {
          displayName: 'Deleted User',
          email: '',
          phone: '',
          photoUrl: '',
          defaultAddress: '',
          lastLat: null,
          lastLng: null,
          liveLocationEnabled: false,
          accountStatus: 'deleted',
          deletedAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        }, { merge: true });
        await setDoc(doc(fbDb, 'customers', uid), {
          displayName: 'Deleted Customer',
          email: '',
          photoUrl: '',
          defaultAddress: '',
          lastLat: null,
          lastLng: null,
          liveLocationEnabled: false,
          accountStatus: 'deleted',
          deletedAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        }, { merge: true });
        for (const addr of state.savedAddresses) {
          try { await deleteDoc(doc(fbDb, 'customerAddresses', addr.id)); } catch (_) {}
        }
        try { await deleteDoc(doc(fbDb, 'locationSharingSessions', uid)); } catch (_) {}
      }
      if (deleteUser) {
        try {
          await deleteUser(u);
        } catch (err) {
          if (err.code === 'auth/requires-recent-login' && reauthenticateWithPopup && GoogleAuthProvider) {
            await reauthenticateWithPopup(u, new GoogleAuthProvider());
            await deleteUser(u);
          } else {
            throw err;
          }
        }
      }
    } catch (err) {
      showToast('Account deletion could not finish online: ' + err.message, true);
      return;
    }
  }

  // Clear local personal profile, addresses, favorites
  state.authUser = null;
  state.savedAddresses = [];
  state.deliveryLat = null;
  state.deliveryLng = null;
  state.customerProfile = normalizeCustomerProfile('guest', { displayName: 'Guest Customer' });
  $('custNameInput').value = '';
  $('custPhoneInput').value = '';
  $('custAddressInput').value = '';
  try {
    localStorage.removeItem(CACHE_KEYS.PROFILE);
    localStorage.removeItem(CACHE_KEYS.ADDRESSES);
    localStorage.removeItem(CACHE_KEYS.FAVORITES);
  } catch (_) {}
  renderCustomerProfileModal();
  $('modalCustomerProfile').classList.add('hidden');
  showToast('Your Dera Shanwari app account has been deleted (your Google Account is unaffected).');
}

function attachCustomerAuthListener() {
  if (!fbAuth || !onAuthStateChanged) return;
  onAuthStateChanged(fbAuth, async (user) => {
    state.authUser = user || null;
    if (user && fbDb) {
      try {
        const uSnap = await getDoc(doc(fbDb, 'users', user.uid));
        if (uSnap.exists() && ['blocked', 'suspended', 'deleted'].includes(String(uSnap.data().accountStatus || '').toLowerCase())) {
          showToast('This Dera Shanwari account is blocked or suspended. Please contact management.', true);
          await stopLiveLocationSharing(true);
          if (signOut) await signOut(fbAuth);
          return;
        }
        const cSnap = await getDoc(doc(fbDb, 'customers', user.uid));
        const merged = {
          uid: user.uid,
          email: user.email || '',
          displayName: user.displayName || state.customerProfile.displayName,
          photoUrl: user.photoURL || '',
          ...(uSnap.exists() ? uSnap.data() : {}),
          ...(cSnap.exists() ? cSnap.data() : {})
        };
        state.customerProfile = normalizeCustomerProfile(user.uid, merged);
        if (state.customerProfile.displayName && !$('custNameInput').value) $('custNameInput').value = state.customerProfile.displayName;
        if (state.customerProfile.phone && !$('custPhoneInput').value) $('custPhoneInput').value = state.customerProfile.phone;
        if (state.customerProfile.defaultAddress && !$('custAddressInput').value) $('custAddressInput').value = state.customerProfile.defaultAddress;
        persistCustomerProfile();

        // Sync saved addresses from Firestore
        onSnapshot(query(collection(fbDb, 'customerAddresses'), where('uid', '==', user.uid)), (snap) => {
          const list = [];
          snap.forEach((d) => list.push(normalizeCustomerAddress(d.id, d.data() || {})));
          if (list.length) {
            state.savedAddresses = list;
            try { localStorage.setItem(CACHE_KEYS.ADDRESSES, JSON.stringify(list)); } catch (_) {}
            const def = list.find((a) => a.isDefault) || list[0];
            if (def && !$('custAddressInput').value) $('custAddressInput').value = def.addressLine;
            if (!$('modalCustomerProfile').classList.contains('hidden')) renderCustomerProfileModal();
          }
        }, () => {});
      } catch (err) {
        console.warn('Customer auth profile hydrate warning:', err.message);
      }
    }
    if (!$('modalCustomerProfile').classList.contains('hidden')) renderCustomerProfileModal();
  });
}

function startRealtimeListeners() {
  if (!fbDb) return;

  attachCustomerAuthListener();

  onSnapshot(doc(fbDb, 'restaurantSettings', 'default'), (snap) => {
    if (!snap.exists()) return;
    const data = snap.data() || {};
    state.settings = { ...DEFAULT_SETTINGS, ...data };
    try { localStorage.setItem(CACHE_KEYS.SETTINGS, JSON.stringify(state.settings)); } catch (_) {}
    renderDailyBannerAndDeals();
    updateOrderModeAndBagUI();
    if (data.latestDealAlert) checkAndFireNewDealNotification(data.latestDealAlert);
  }, (err) => console.warn('Settings sync error:', err.message));

  // Counter-published Dynamic Daily Deals (Customer read-only)
  onSnapshot(collection(fbDb, 'dailyDeals'), (snap) => {
    if (snap.empty && snap.metadata && snap.metadata.fromCache && state.dailyDeals.length > 0) return;
    const deals = [];
    snap.forEach((d) => deals.push(normalizeDailyDeal(d.id, d.data() || {})));
    state.dailyDeals = deals;
    try { localStorage.setItem(CACHE_KEYS.DEALS, JSON.stringify(deals)); } catch (_) {}
    renderDailyBannerAndDeals();
  }, (err) => console.warn('DailyDeals sync error:', err.message));

  // Canonical Live Menu Items (overrides offline fallback completely)
  onSnapshot(collection(fbDb, 'menuItems'), (snap) => {
    if (snap.empty) return;
    const map = new Map(buildDefaultMenu().map((m) => [m.id, m]));
    snap.forEach((d) => {
      const x = d.data() || {};
      if (!x.name) return;
      map.set(d.id, normalizeMenuItem(d.id, x, IMG_BASE));
    });
    state.menuItems = Array.from(map.values());
    try { localStorage.setItem(CACHE_KEYS.CATALOG, JSON.stringify(state.menuItems)); } catch (_) {}
    renderCategories();
    renderMenuGrid();
  }, (err) => console.warn('Menu sync error:', err.message));

  // Dynamic Admin-configured Tables
  onSnapshot(collection(fbDb, 'tables'), (snap) => {
    const next = {};
    const list = [];
    snap.forEach((d) => {
      const t = normalizeTable(d.id, d.data() || {});
      next[t.id] = t;
      list.push(t);
    });
    if (list.length) {
      list.sort((a, b) => Number(String(a.id).replace(/\D/g, '') || 0) - Number(String(b.id).replace(/\D/g, '') || 0));
      state.tablesList = list;
    }
    state.tablesMap = next;
    renderTableButtons($('tableGridSelector'));
    renderTableButtons($('tablePickerGrid'));
  }, (err) => console.warn('Tables sync error:', err.message));

  subscribeToMyOrdersTracking();
}

// ---------------- NETWORK MONITOR & PWA SERVICE WORKER ----------------
function updateNetworkState() {
  const online = navigator.onLine;
  const pill = $('networkStatusPill');
  pill.classList.toggle('online', online);
  pill.classList.toggle('offline', !online);
  $('networkStatusLabel').textContent = online ? 'Live' : 'Offline';
  $('offlineBar').classList.toggle('hidden', online);
  updateSyncBanner();
  if (online) offlineQueue.flush().catch(() => {});
}

function registerOfflineServiceWorker() {
  if (!('serviceWorker' in navigator) || !window.location.protocol.startsWith('http')) return;
  navigator.serviceWorker.register('./sw.js').then((reg) => {
    if (reg.waiting) {
      state.swWaitingReg = reg;
      updateSyncBanner();
    }
    reg.addEventListener('updatefound', () => {
      const installing = reg.installing;
      if (!installing) return;
      installing.addEventListener('statechange', () => {
        if (installing.state === 'installed' && navigator.serviceWorker.controller) {
          state.swWaitingReg = reg;
          updateSyncBanner();
        }
      });
    });
  }).catch((err) => console.warn('SW register warning:', err.message));

  const hadController = Boolean(navigator.serviceWorker.controller);
  let reloadedForUpdate = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController || reloadedForUpdate) return;
    reloadedForUpdate = true;
    window.location.reload();
  });
}

// ---------------- EVENT BINDINGS ----------------
function bindEvents() {
  window.addEventListener('online', updateNetworkState);
  window.addEventListener('offline', updateNetworkState);
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    state.deferredInstallPrompt = e;
    updateSyncBanner();
  });

  if (window.matchMedia) {
    try {
      window.matchMedia('(prefers-color-scheme: light)').addEventListener('change', () => {
        if (state.themeMode === 'system') applyThemeMode('system', false);
      });
    } catch (_) {}
  }

  $('btnBrandHome').addEventListener('click', () => {
    state.selectedCategory = 'All Menu';
    state.onlyFavorites = false;
    state.searchQuery = '';
    $('menuSearchInput').value = '';
    $('btnClearSearch').classList.add('hidden');
    renderCategories();
    renderMenuGrid();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  });

  // Cycle Theme: light -> dark -> system (also directly selectable in Profile modal)
  $('btnThemeToggle').addEventListener('click', () => {
    const order = ['light', 'dark', 'system'];
    const curIdx = order.indexOf(state.themeMode);
    const next = order[(curIdx + 1) % order.length];
    applyThemeMode(next, true);
    showToast(`Theme set to ${next === 'light' ? 'White / Light' : next === 'dark' ? 'Dark' : 'System Default'}`);
  });

  $('profileThemeGroup').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-theme-mode]');
    if (!btn) return;
    applyThemeMode(btn.dataset.themeMode, true);
  });

  // Profile Modal & Controls
  $('btnOpenProfile').addEventListener('click', () => {
    renderCustomerProfileModal();
    $('modalCustomerProfile').classList.remove('hidden');
  });
  $('btnCloseCustomerProfile').addEventListener('click', () => $('modalCustomerProfile').classList.add('hidden'));
  $('btnGoogleSignInCust').addEventListener('click', handleCustomerGoogleSignIn);
  $('btnCustSignOut').addEventListener('click', handleCustomerSignOut);
  $('btnCustDisconnectGoogle').addEventListener('click', handleDisconnectGoogle);
  $('btnDeleteDeraAccount').addEventListener('click', handleDeleteDeraAppAccount);

  $('btnSaveCustomerProfile').addEventListener('click', async () => {
    const name = $('profNameInput').value.trim();
    const phone = $('profPhoneInput').value.trim();
    if (name) $('custNameInput').value = name;
    if (phone) $('custPhoneInput').value = phone;
    state.customerProfile.displayName = name || state.customerProfile.displayName || 'Guest Customer';
    state.customerProfile.phone = phone;
    state.customerProfile.phoneKey = normalizePhoneKey(phone);
    await syncCustomerProfileToFirestore();
    renderCustomerProfileModal();
    showToast('Profile saved!');
  });

  $('btnPinCurrentGps').addEventListener('click', () => pinCurrentGpsLocation(false));
  $('btnToggleLiveLocation').addEventListener('click', toggleLiveLocationSharing);

  $('btnAddSavedAddress').addEventListener('click', async () => {
    const label = $('newAddrLabelInput').value.trim() || 'Home';
    const landmark = $('newAddrLandmarkInput').value.trim();
    const addressLine = $('newAddrLineInput').value.trim();
    if (!addressLine) { showToast('Enter street / area address first.', true); return; }
    const isFirst = state.savedAddresses.length === 0;
    const newAddr = normalizeCustomerAddress(`addr_${Date.now()}`, {
      label,
      addressLine,
      landmark,
      lat: state.deliveryLat,
      lng: state.deliveryLng,
      isDefault: isFirst,
      updatedAt: new Date().toISOString()
    });
    state.savedAddresses.push(newAddr);
    if (isFirst) {
      state.customerProfile.defaultAddressId = newAddr.id;
      state.customerProfile.defaultAddress = newAddr.addressLine;
      $('custAddressInput').value = newAddr.addressLine;
    }
    $('newAddrLabelInput').value = '';
    $('newAddrLandmarkInput').value = '';
    $('newAddrLineInput').value = '';
    persistCustomerProfile();
    renderCustomerProfileModal();
    if (fbDb && state.authUser) {
      try {
        await setDoc(doc(fbDb, 'customerAddresses', newAddr.id), { ...newAddr, uid: state.authUser.uid, updatedAt: serverTimestamp() });
      } catch (_) {}
    }
    showToast(`Saved address "${label}"`);
  });

  $('savedAddressesList').addEventListener('click', async (e) => {
    const defBtn = e.target.closest('[data-addr-default]');
    if (defBtn) {
      const id = defBtn.dataset.addrDefault;
      state.savedAddresses.forEach((a) => { a.isDefault = a.id === id; });
      const chosen = state.savedAddresses.find((a) => a.id === id);
      if (chosen) {
        state.customerProfile.defaultAddressId = chosen.id;
        state.customerProfile.defaultAddress = chosen.addressLine;
        $('custAddressInput').value = chosen.addressLine;
        if (typeof chosen.lat === 'number') state.deliveryLat = chosen.lat;
        if (typeof chosen.lng === 'number') state.deliveryLng = chosen.lng;
      }
      persistCustomerProfile();
      renderCustomerProfileModal();
      showToast('Default delivery address updated');
      return;
    }
    const delBtn = e.target.closest('[data-addr-del]');
    if (delBtn) {
      const id = delBtn.dataset.addrDel;
      state.savedAddresses = state.savedAddresses.filter((a) => a.id !== id);
      persistCustomerProfile();
      renderCustomerProfileModal();
      if (fbDb && state.authUser) {
        try { await deleteDoc(doc(fbDb, 'customerAddresses', id)); } catch (_) {}
      }
      showToast('Address removed');
    }
  });

  $('btnHeaderWhatsApp').addEventListener('click', sendWhatsAppOrder);
  $('btnOfflineWhatsApp').addEventListener('click', sendWhatsAppOrder);
  $('btnToggleNotify').addEventListener('click', toggleDealNotifications);
  $('btnEnableDealPush').addEventListener('click', toggleDealNotifications);

  $('btnOpenTracker').addEventListener('click', () => { renderTrackerModal(); $('modalTracker').classList.remove('hidden'); });
  $('btnCloseTracker').addEventListener('click', () => $('modalTracker').classList.add('hidden'));

  // Hero Promotional Banner Slider & Order Deal CTA
  $('btnBannerOrderDeal').addEventListener('click', () => {
    const dealId = $('btnBannerOrderDeal').dataset.dealId;
    const deal = getActivePublishedDeals().find((d) => d.id === dealId);
    if (deal) addDealToBag(deal);
  });

  $('btnBannerAction').addEventListener('click', () => {
    const activeDeals = getActivePublishedDeals();
    if (activeDeals.length) {
      $('dailyDealsWrap').scrollIntoView({ behavior: 'smooth', block: 'start' });
    } else {
      $('menuGrid').scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  });

  $('btnBannerPrev').addEventListener('click', () => {
    const list = getActivePublishedDeals();
    if (list.length <= 1) return;
    state.bannerSlideIdx = (state.bannerSlideIdx - 1 + list.length) % list.length;
    renderDailyBannerAndDeals(true);
  });

  $('btnBannerNext').addEventListener('click', () => {
    const list = getActivePublishedDeals();
    if (list.length <= 1) return;
    state.bannerSlideIdx = (state.bannerSlideIdx + 1) % list.length;
    renderDailyBannerAndDeals(true);
  });

  $('bannerSliderDots').addEventListener('click', (e) => {
    const dot = e.target.closest('[data-slide-idx]');
    if (!dot) return;
    state.bannerSlideIdx = Number(dot.dataset.slideIdx) || 0;
    renderDailyBannerAndDeals(true);
  });

  $('dailyDealsStrip').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-order-deal-id]');
    if (!btn) return;
    const deal = getActivePublishedDeals().find((d) => d.id === btn.dataset.orderDealId);
    if (deal) addDealToBag(deal);
  });

  const searchInput = $('menuSearchInput');
  const clearBtn = $('btnClearSearch');
  searchInput.addEventListener('input', () => {
    state.searchQuery = searchInput.value;
    clearBtn.classList.toggle('hidden', !state.searchQuery);
    renderMenuGrid();
  });
  clearBtn.addEventListener('click', () => {
    state.searchQuery = ''; searchInput.value = ''; clearBtn.classList.add('hidden'); renderMenuGrid();
  });

  $('btnFilterFavorites').addEventListener('click', () => { state.onlyFavorites = !state.onlyFavorites; renderCategories(); renderMenuGrid(); });
  $('btnResetFilters').addEventListener('click', () => {
    state.selectedCategory = 'All Menu'; state.onlyFavorites = false; state.searchQuery = '';
    searchInput.value = ''; clearBtn.classList.add('hidden');
    renderCategories(); renderMenuGrid();
  });

  $('categoryStrip').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-cat]');
    if (!btn) return;
    state.onlyFavorites = false;
    state.selectedCategory = btn.dataset.cat;
    renderCategories(); renderMenuGrid();
  });

  $('menuGrid').addEventListener('click', (e) => {
    const favBtn = e.target.closest('[data-fav-id]');
    if (favBtn) {
      e.stopPropagation();
      const id = favBtn.dataset.favId;
      const idx = state.favorites.indexOf(id);
      if (idx >= 0) state.favorites.splice(idx, 1); else state.favorites.push(id);
      try { localStorage.setItem(CACHE_KEYS.FAVORITES, JSON.stringify(state.favorites)); } catch (_) {}
      renderMenuGrid();
      return;
    }
    const decBtn = e.target.closest('[data-dec-id]');
    if (decBtn) {
      e.stopPropagation();
      const idx = state.cart.findIndex((c) => c.itemId === decBtn.dataset.decId);
      if (idx >= 0) {
        state.cart[idx].qty -= 1;
        state.cart[idx].quantity = state.cart[idx].qty;
        if (state.cart[idx].qty <= 0) state.cart.splice(idx, 1);
        renderMenuGrid(); updateOrderModeAndBagUI();
      }
      return;
    }
    const incBtn = e.target.closest('[data-inc-id]');
    if (incBtn) {
      e.stopPropagation();
      const item = state.menuItems.find((m) => m.id === incBtn.dataset.incId);
      if (item) addItemToBag(item, null);
      return;
    }
    const addBtn = e.target.closest('[data-add-id]');
    if (addBtn) {
      const item = state.menuItems.find((m) => m.id === addBtn.dataset.addId);
      if (!item) return;
      const options = resolveMenuVariants(item);
      if (options.length > 1) {
        openPortionSelectionModal(item);
      } else {
        addItemToBag(item, options[0]);
      }
      return;
    }
    const openItemEl = e.target.closest('[data-open-item]');
    if (openItemEl) {
      const item = state.menuItems.find((m) => m.id === openItemEl.dataset.openItem);
      if (item) openPortionSelectionModal(item);
    }
  });

  $('variantOptionsList').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-var-id]');
    if (!btn || btn.disabled) return;
    const item = state.menuItems.find((m) => m.id === btn.dataset.itemId);
    const options = item ? resolveMenuVariants(item) : [];
    const variant = options.find((v) => v.variantId === btn.dataset.varId);
    if (item && variant) {
      addItemToBag(item, variant);
      $('modalVariants').classList.add('hidden');
    }
  });
  $('btnCloseVariants').addEventListener('click', () => $('modalVariants').classList.add('hidden'));

  $('bottomModeDock').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-mode]');
    if (!btn) return;
    state.orderMode = btn.dataset.mode;
    updateOrderModeAndBagUI();
    if (state.orderMode === 'dine_in' && !state.selectedTableId) {
      renderTableButtons($('tablePickerGrid'));
      $('modalTablePicker').classList.remove('hidden');
    }
  });

  $('btnQuickSelectTable').addEventListener('click', () => { renderTableButtons($('tablePickerGrid')); $('modalTablePicker').classList.remove('hidden'); });
  $('btnQuickScanQr').addEventListener('click', openQrScanner);
  $('btnModalScanQr').addEventListener('click', openQrScanner);
  $('btnOpenScannerFromPicker').addEventListener('click', openQrScanner);
  $('btnCloseTablePicker').addEventListener('click', () => $('modalTablePicker').classList.add('hidden'));

  $('pickerGuestGroup').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-guest]');
    if (!btn) return;
    state.guestCount = Number(btn.dataset.guest);
    document.querySelectorAll('#pickerGuestGroup .pill-choice').forEach((b) => b.classList.toggle('active', b === btn));
    updateOrderModeAndBagUI();
  });

  $('tablePickerGrid').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-pick-table]');
    if (!btn) return;
    state.selectedTableId = btn.dataset.pickTable;
    renderTableButtons($('tablePickerGrid'));
    updateOrderModeAndBagUI();
  });

  $('btnConfirmTablePicker').addEventListener('click', () => {
    if (!state.selectedTableId) { showToast('Please tap a Table button first', true); return; }
    $('modalTablePicker').classList.add('hidden');
    updateOrderModeAndBagUI();
  });

  $('btnCloseQrScanner').addEventListener('click', stopQrScanner);
  $('btnApplyManualTable').addEventListener('click', () => {
    const val = $('manualTableInput').value.trim();
    if (val) handleScannedQrPayload(val);
  });

  $('btnOpenBag').addEventListener('click', () => { updateOrderModeAndBagUI(); $('modalBag').classList.remove('hidden'); });
  $('btnCloseBag').addEventListener('click', () => $('modalBag').classList.add('hidden'));
  $('btnClearBag').addEventListener('click', () => { state.cart = []; renderMenuGrid(); updateOrderModeAndBagUI(); $('modalBag').classList.add('hidden'); });

  $('bagItemsList').addEventListener('click', (e) => {
    const dec = e.target.closest('[data-bag-dec]');
    if (dec) {
      const i = Number(dec.dataset.bagDec);
      state.cart[i].qty -= 1;
      if (state.cart[i].qty <= 0) state.cart.splice(i, 1);
      renderMenuGrid(); updateOrderModeAndBagUI();
      return;
    }
    const inc = e.target.closest('[data-bag-inc]');
    if (inc) { state.cart[Number(inc.dataset.bagInc)].qty += 1; renderMenuGrid(); updateOrderModeAndBagUI(); }
  });

  $('modalOrderTypeGroup').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-modal-mode]');
    if (!btn) return;
    state.orderMode = btn.dataset.modalMode;
    updateOrderModeAndBagUI();
  });

  $('tableGridSelector').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-pick-table]');
    if (!btn) return;
    state.selectedTableId = btn.dataset.pickTable;
    updateOrderModeAndBagUI();
  });

  $('guestCountSelector').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-mguest]');
    if (!btn) return;
    state.guestCount = Number(btn.dataset.mguest);
    document.querySelectorAll('#guestCountSelector .pill-choice').forEach((b) => b.classList.toggle('active', b === btn));
    updateOrderModeAndBagUI();
  });

  $('btnDetectGps').addEventListener('click', () => {
    const status = $('gpsStatusText');
    if (!navigator.geolocation) { showToast('GPS not supported on this device', true); return; }
    status.textContent = 'Detecting your live GPS coordinates...';
    status.classList.remove('hidden');
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        state.deliveryLat = Number(pos.coords.latitude.toFixed(6));
        state.deliveryLng = Number(pos.coords.longitude.toFixed(6));
        const pinUrl = `https://maps.google.com/?q=${state.deliveryLat},${state.deliveryLng}`;
        const cur = $('custAddressInput').value.trim();
        $('custAddressInput').value = cur ? `${cur} (GPS: ${pinUrl})` : `GPS Pin: ${pinUrl}`;
        status.textContent = `GPS Location Attached (${state.deliveryLat}, ${state.deliveryLng})`;
        persistCustomerProfile();
      },
      () => { status.textContent = 'Unable to access GPS. Please type your address.'; },
      { enableHighAccuracy: true, timeout: 8000 }
    );
  });

  $('paymentMethodGroup').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-pay-method]');
    if (!btn) return;
    state.paymentMethod = btn.dataset.payMethod;
    document.querySelectorAll('#paymentMethodGroup .pill-choice').forEach((b) => b.classList.toggle('active', b === btn));

    const isOnlinePay = state.paymentMethod === 'EasyPaisa' || state.paymentMethod === 'JazzCash';
    $('onlinePayProofBox').classList.toggle('hidden', !isOnlinePay);
    if (state.paymentMethod === 'EasyPaisa') {
      $('payAccountTitle').textContent = state.settings.easypaisaTitle || 'Dera Shanwari Restaurant';
      $('payAccountNumber').textContent = state.settings.easypaisaNumber || '0343-0100786';
    } else if (state.paymentMethod === 'JazzCash') {
      $('payAccountTitle').textContent = state.settings.jazzcashTitle || 'Dera Shanwari Restaurant';
      $('payAccountNumber').textContent = state.settings.jazzcashNumber || '0343-0100786';
    }
  });

  $('btnCopyAccount').addEventListener('click', () => {
    const num = $('payAccountNumber').textContent.trim();
    navigator.clipboard?.writeText(num).then(() => showToast(`Copied: ${num}`)).catch(() => {});
  });

  $('proofFileInput').addEventListener('change', (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!/^image\/(jpeg|png|webp|heic)$/i.test(file.type)) {
      showToast('Only JPG, PNG, WEBP or HEIC images are allowed for payment proof.', true);
      e.target.value = '';
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      showToast('Payment screenshot must be 5 MB or smaller.', true);
      e.target.value = '';
      return;
    }
    state.proofFile = file;
    const reader = new FileReader();
    reader.onload = () => {
      state.proofDataUrl = String(reader.result || '');
      $('proofPreviewImg').src = state.proofDataUrl;
      $('proofPreviewWrap').classList.remove('hidden');
    };
    reader.readAsDataURL(file);
  });

  $('btnRemoveProof').addEventListener('click', () => {
    state.proofFile = null;
    state.proofDataUrl = '';
    $('proofFileInput').value = '';
    $('proofPreviewWrap').classList.add('hidden');
  });

  $('btnPlaceWhatsApp').addEventListener('click', sendWhatsAppOrder);
  $('btnPlaceOnline').addEventListener('click', (e) => submitLiveOrder(e.currentTarget));

  $('trackerOrdersList').addEventListener('click', (e) => {
    const reBtn = e.target.closest('[data-reorder-id]');
    if (reBtn) {
      const ord = state.myOrders.find((o) => o.id === reBtn.dataset.reorderId);
      if (ord && Array.isArray(ord.items)) {
        state.cart = ord.items.map((it) => ({
          key: it.key || it.itemId,
          itemId: it.itemId || it.id,
          name: it.name,
          variantName: it.variantName || '',
          unitPrice: toPkrInt(it.unitPricePkr ?? it.unitPrice ?? 0),
          unitPricePkr: toPkrInt(it.unitPricePkr ?? it.unitPrice ?? 0),
          qty: Number(it.quantity ?? it.qty ?? 1)
        }));
        $('modalTracker').classList.add('hidden');
        renderMenuGrid();
        updateOrderModeAndBagUI();
        $('modalBag').classList.remove('hidden');
        showToast(`Loaded #${ord.orderNumber} into your bag`);
      }
      return;
    }
    const rateBtn = e.target.closest('[data-rate-id]');
    if (rateBtn) {
      state.reviewOrderId = rateBtn.dataset.rateId;
      state.reviewOrderNumber = rateBtn.dataset.rateNum || '';
      $('reviewOrderLabel').textContent = `Order #${state.reviewOrderNumber}`;
      $('modalReview').classList.remove('hidden');
    }
  });

  $('starRatingGroup').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-star]');
    if (!btn) return;
    state.reviewStars = Number(btn.dataset.star);
    document.querySelectorAll('#starRatingGroup .star-btn').forEach((b) => {
      b.classList.toggle('active', Number(b.dataset.star) <= state.reviewStars);
    });
  });

  $('btnSubmitReview').addEventListener('click', async (e) => {
    const comment = $('reviewCommentInput').value.trim();
    await withActionLock('submit_review', e.currentTarget, async () => {
      if (fbDb && state.reviewOrderId) {
        try {
          await setDoc(doc(fbDb, 'reviews', `rev_${state.reviewOrderId}`), {
            orderId: state.reviewOrderId,
            orderNumber: state.reviewOrderNumber,
            stars: state.reviewStars,
            comment,
            customerName: $('custNameInput').value.trim() || 'Customer',
            createdAt: serverTimestamp()
          });
        } catch (err) {
          showToast('Review could not be submitted: ' + err.message, true);
          return;
        }
      }
      $('reviewCommentInput').value = '';
      $('modalReview').classList.add('hidden');
      showToast('Thank you for your feedback!');
    });
  });
  $('btnCloseReview').addEventListener('click', () => $('modalReview').classList.add('hidden'));

  document.querySelectorAll('.modal-backdrop').forEach((bd) => {
    bd.addEventListener('click', (e) => {
      if (e.target === bd) {
        if (bd.id === 'modalQrScanner') stopQrScanner();
        else bd.classList.add('hidden');
      }
    });
  });
}

async function bootCustomerApp() {
  hydrateFromLocalCache();
  applyUrlQuerySelection();
  updateNotifyUI();
  renderDailyBannerAndDeals();
  renderCategories();
  renderMenuGrid();
  updateOrderModeAndBagUI();
  updateTrackerBadge();
  state.queueStats = await offlineQueue.getStats();
  updateNetworkState();
  bindEvents();
  registerOfflineServiceWorker();
  connectFirebaseAsync().then((ok) => {
    if (ok) {
      startRealtimeListeners();
      if (navigator.onLine) offlineQueue.flush().catch(() => {});
    }
  });
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bootCustomerApp);
else bootCustomerApp();
