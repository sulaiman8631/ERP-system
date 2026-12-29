export const PERMS = {
  order: "الطلبيات وعروض الأسعار", sale: "فواتير البيع", sale_return: "مرتجع البيع", purchase: "فواتير الشراء", purchase_return: "مرتجع الشراء",
  receipt: "سندات القبض", payment: "سندات الدفع", journal: "سندات القيد", cheque: "حركات الشيكات", void: "إلغاء كل المستندات",
  view_sale: "عرض فواتير البيع", view_sale_return: "عرض مرتجع البيع", view_purchase: "عرض فواتير الشراء", view_purchase_return: "عرض مرتجع الشراء", view_order: "عرض الطلبيات",
  view_receipt: "عرض سندات القبض", view_payment: "عرض سندات الدفع", view_journal: "عرض سندات القيد",
  void_sale: "إلغاء فواتير البيع", void_sale_return: "إلغاء مرتجع البيع", void_purchase: "إلغاء فواتير الشراء", void_purchase_return: "إلغاء مرتجع الشراء",
  void_receipt: "إلغاء سندات القبض", void_payment: "إلغاء سندات الدفع", void_journal: "إلغاء سندات القيد", void_cheque: "التراجع عن حركات الشيكات",
  items: "تعديل المواد والأسعار", parties: "تعديل العملاء والموردين", accounts: "تعديل شجرة الحسابات",
  stock: "المناقلة والجرد", stock_reports: "التقارير المخزنية والملخص اليومي", reports: "كل التقارير وكشوف الحسابات", cost: "رؤية التكلفة والأرباح", settings: "الإعدادات وإقفال الفترات",
  price: "تعديل سعر البيع", discount: "إعطاء خصم أو هدية", below_cost: "البيع بأقل من التكلفة", credit_over: "تجاوز سقف دين العميل",
  tax_edit: "تغيير نسبة الضريبة في المستند", back_date: "تغيير تاريخ المستند", balance: "رؤية أرصدة العملاء والموردين",
  quantity: "رؤية كميات المواد", all_accounts: "اختيار أي حساب، لا العملاء والموردين فقط", export: "تصدير البيانات إلى Excel",
} as const;
export type Perm = keyof typeof PERMS;
export type User = any;
