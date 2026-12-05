// إعدادات الاتصال بقاعدة بيانات كتف (مشروع Supabase مستقل: katf-pos)
// المفتاح ده "عام" بطبيعته؛ الحماية الحقيقية على السيرفر (صلاحيات كل مستخدم)
window.KATF_CONFIG = {
  url: 'https://bolfpncgerzzdnrmdyzh.supabase.co',
  anonKey: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImJvbGZwbmNnZXJ6emRucm1keXpoIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTY0NTk3MTEsImV4cCI6MjExMjAzNTcxMX0._VcD16ND3R6-eu12RXl9SW0dyiVO-SiRDTfoPxT-2ss',
  // صور صفحة الدخول: ضيف صور المكان في فولدر assets واكتب اسمها هنا
  // fit: 'cover' للصور العادية، و 'contain' للوجو
  photos: [
    { src: 'assets/katf-logo.jpg', fit: 'contain' },
    { src: 'assets/latte.jpg', fit: 'cover' },
    { src: 'assets/coffee-pour.jpg', fit: 'cover' },
    { src: 'assets/v60.jpg', fit: 'cover' }
  ]
};
