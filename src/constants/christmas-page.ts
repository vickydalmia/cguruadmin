import type { SectionLabel } from './homepage-sections';

export const CHRISTMAS_PAGE_UID = 'api::christmas-page.christmas-page';

export const CHRISTMAS_SECTION_LABELS: SectionLabel[] = [
  { attr: 'enabled', label: 'Enable template', description: 'Assign Christmas Template to one Store, Brand, Category or Bank, then turn this on. Off keeps that entity on its normal page. Only that entity shows the Christmas design.' },
  { attr: 'title', label: 'Page title', description: 'Campaign name for the breadcrumb and accessible page heading. This does not replace the owner entity’s SEO title.' },
  { attr: 'hero', label: '1 · Hero', description: 'Headline, short description, button and up to 3 Store or Brand logos inside the hanging ornaments. The button scrolls to the first offer section. Empty title hides the hero.' },
  { attr: 'topBrands', label: '2 · Favourite brands', description: 'Add Stores or Brands in display order. Select one merchant per row. Discount text is shown exactly as entered; the percentage is shown in bold.' },
  { attr: 'featured', label: '3 · Featured Coupons', description: 'Each category is one tab. Pick Coupons to control a tab, or leave them empty to show that category’s saved order and newest live Coupons. Offers per tab sets how many each tab shows. Tabs without live Coupons are hidden.' },
  { attr: 'productSection', label: '4 · Product Deals', description: 'Pick Deals for the slider, or leave them empty to show the newest live Deals — from the categories you choose, or from the whole site when none are chosen. Deal limit applies to the automatic list only.' },
  { attr: 'exploreCategories', label: '5 · Explore all categories', description: 'Add categories in order. Empty Coupon selections show every live Coupon in that category. Offers per load sets how many show first and how many each Load more adds. Show all deals adds a first tile with every Coupon in this section. Common categories (clothing, fashion, travel, home, beauty, perfumes, electronics, furniture, fitness, hosting, software, antivirus) have built-in Christmas artwork; an image override with a transparent background replaces it.' },
  { attr: 'faq', label: '6 · Frequently asked questions', description: 'Enable and add questions for this page. Empty or disabled hides this section.' },
  { attr: 'popularSearches', label: '7 · Popular searches', description: 'Select Stores, Brands, Categories or Banks to link below the FAQs.' },
];
