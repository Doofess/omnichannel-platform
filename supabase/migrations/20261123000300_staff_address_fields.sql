-- D507 (with the address part of D505): a staff member's home address becomes four fields, country, city, street and house
-- number, in place of the one free-text home_address (20261120000200). The country is fixed to Israel and set only with a
-- city; the city is a row of the read-only app.localities; the tree is country, city, street, house number: a city alone is
-- allowed, a street needs a city, a house number needs a street and a city, and the whole address may be empty.
--
-- app.localities is the government's list of localities (data.gov.il, resource 5c78e9fa-c2e2-4771-93ff-7f400a12f7ba,
-- downloaded 2026-11-23), reduced and cleaned by scripts/localities/generate.mjs from scripts/localities/snapshot.json;
-- the INSERT below is that script's output, never edited by hand:
--   node scripts/localities/generate.mjs
-- Its key is the government's own integer locality code, not a UUID: the code is the stable identity the source publishes
-- and the staff rows point at it (precedent: role_permissions, whose natural key is also its identity). Like observances the
-- table is shared by every organization, so it has no tenant column; every app_api session may read it and nobody but the
-- owner writes it. A later list update is a new migration that adds or renames rows; a code a staff row still uses cannot
-- be deleted (the foreign key), so a retired locality stays in the table.
--
-- Rows saved before this change hold the old text in home_street with no city (step 3 copies it, and the version trigger is
-- off so no row's version moves). Two of the three tree links are table CHECKs because those rows satisfy them: the country
-- is set exactly when the city is, and a house number needs a street and a city. "A street needs a city" cannot be a CHECK
-- (a legacy row breaks it, and a NOT VALID check is checked again on every update of the row, so an email change would
-- fail), so it lives in the guard trigger and in the two writers, and applies only when the address changes: a legacy
-- street can be written back unchanged, and the person picks a city or clears the street to change it.
--
-- The statements run in this order because the contact guard trigger depends on home_address: the table and its rows, the
-- new columns, the copy, the trigger dropped, the guard function replaced, the old column dropped, the trigger recreated
-- on the new columns, then the helpers and the writers.

-- 1. The localities ----------------------------------------------------------------------------------------------------
CREATE TABLE app.localities (
  code    integer PRIMARY KEY CHECK (code > 0),
  name_he text    NOT NULL CHECK (name_he = btrim(name_he) AND name_he <> ''),
  name_en text    CHECK (name_en IS NULL OR (name_en = btrim(name_en) AND name_en <> ''))
);

ALTER TABLE app.localities ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.localities FORCE ROW LEVEL SECURITY;

GRANT SELECT ON app.localities TO app_api;
CREATE POLICY localities_select ON app.localities FOR SELECT TO app_api USING (true);

-- Generated rows (node scripts/localities/generate.mjs)
INSERT INTO app.localities (code, name_he, name_en) VALUES
(7, 'שחר', 'Shahar'),
(10, 'תירוש', 'Tirosh'),
(11, 'ניר ח"ן', 'Nir Hen'),
(13, 'חצבה', 'Hazeva'),
(15, 'נועם', 'No''am'),
(16, 'בית ניר', 'Bet Nir'),
(18, 'שדה משה', 'Sede Moshe'),
(21, 'באר אורה', 'Be''er Ora'),
(22, 'מקווה ישראל', 'Miqwe Yisra''el'),
(23, 'אמציה', 'Amazya'),
(24, 'לכיש', 'Lakhish'),
(26, 'ראש פינה', 'Rosh Pinna'),
(27, 'שדות מיכה', 'Sedot Mikha'),
(28, 'מזכרת בתיה', 'Mazkeret Batya'),
(29, 'יסוד המעלה', 'Yesud Hama''ala'),
(31, 'אופקים', 'Ofaqim'),
(32, 'עוצם', 'Ozem'),
(33, 'בת שלמה', 'Bat Shelomo'),
(35, 'גדות', 'Gadot'),
(36, 'שדה דוד', 'Sede Dawid'),
(37, 'איתן', 'Etan'),
(39, 'גפן', 'Gefen'),
(41, 'אליכין', 'Elyakhin'),
(43, 'מטולה', 'Metula'),
(44, 'זוהר', 'Zohar'),
(46, 'יבנאל', 'Yavne''el'),
(47, 'כפר תבור', 'Kefar Tavor'),
(48, 'מנחמיה', 'Menahemya'),
(49, 'אילניה', 'Ilaniyya'),
(52, 'לוזית', 'Luzit'),
(53, 'עתלית', 'Atlit'),
(55, 'נוגה', 'Nogah'),
(57, 'כנרת (קבוצה)', 'Kinneret (Qevuza)'),
(58, 'מצפה', 'Mizpa'),
(59, 'נחושה', 'Nehusha'),
(62, 'דגניה א''', 'Deganya Alef'),
(63, 'כנרת (מושבה)', 'Kinneret (Moshava)'),
(64, 'יד רמב"ם', 'Yad Rambam'),
(65, 'מגדל', 'Migdal'),
(66, 'מרחביה (קיבוץ)', 'Merhavya (Qibbuz)'),
(67, 'אור הנר', 'Or Haner'),
(69, 'ניר עוז', 'Nir Oz'),
(70, 'אשדוד', 'Ashdod'),
(71, 'אשבול', 'Eshbol'),
(72, 'גן שמואל', 'Gan Shemu''el'),
(74, 'עין הוד', 'En Hod'),
(76, 'כפר גלעדי', 'Kefar Gil''adi'),
(77, 'איילת השחר', 'Ayyelet Hashahar'),
(78, 'קרית ענבים', 'Qiryat Anavim'),
(79, 'דגניה ב''', 'Deganya Bet'),
(80, 'נהלל', 'Nahalal'),
(82, 'עין חרוד (מאוחד)', 'En Harod (Me''uhad)'),
(84, 'תל יוסף', 'Tel Yosef'),
(85, 'כפר יחזקאל', 'Kefar Yehezqel'),
(86, 'גבע', 'Geva'),
(88, 'כרם בן שמן', 'Kerem Ben Shemen'),
(89, 'עין חרוד (איחוד)', 'En Harod (Ihud)'),
(90, 'חפצי-בה', 'Hefzi-Bah'),
(92, 'גיניגר', 'Ginnegar'),
(94, 'בלפוריה', 'Balfuriyya'),
(95, 'בית אלפא', 'Bet Alfa'),
(96, 'יגור', 'Yagur'),
(97, 'מרחביה (מושב)', 'Merhavya (Moshav)'),
(98, 'כפר מל"ל', 'Kefar Malal'),
(99, 'מצפה רמון', 'Mizpe Ramon'),
(102, 'מאיר שפיה', 'Me''ir Shefeya'),
(103, 'תל עדשים', 'Tel Adashim'),
(104, 'מזרע', 'Mizra'),
(106, 'כפר גדעון', 'Kefar Gid''on'),
(107, 'כפר סילבר', 'Kefar Silver'),
(112, 'כפר חסידים א''', 'Kefar Hasidim Alef'),
(113, 'אדירים', 'Addirim'),
(115, 'חופית', 'Hofit'),
(122, 'רמת ישי', 'Ramat Yishay'),
(126, 'שריד', 'Sarid'),
(127, 'רמת רחל', 'Ramat Rahel'),
(128, 'גת רימון', 'Gat Rimmon'),
(130, 'משמר העמק', 'Mishmar Haemeq'),
(132, 'כפר ברוך', 'Kefar Barukh'),
(133, 'גבת', 'Gevat'),
(134, 'יפעת', 'Yif''at'),
(135, 'רמת דוד', 'Ramat Dawid'),
(139, 'עין שמר', 'En Shemer'),
(140, 'כפר יהושע', 'Kefar Yehoshua'),
(141, 'ברק', 'Baraq'),
(142, 'שדה יעקב', 'Sede Ya''aqov'),
(143, 'בית זרע', 'Bet Zera'),
(144, 'גן שלמה', 'Gan Shelomo'),
(145, 'גדיש', 'Gadish'),
(146, 'דבורה', 'Devora'),
(147, 'גבעת ברנר', 'Giv''at Brenner'),
(154, 'תל מונד', 'Tel Mond'),
(155, 'באר טוביה', 'Be''er Tuveya'),
(156, 'עיינות', 'Ayanot'),
(157, 'עין ורד', 'En Wered'),
(158, 'נען', 'Na''an'),
(159, 'בית חנן', 'Bet Hanan'),
(160, 'חולדה', 'Hulda'),
(162, 'חירות', 'Herut'),
(163, 'תימורים', 'Timmorim'),
(164, 'מלאה', 'Mele''a'),
(165, 'ניר יפה', 'Nir Yafe'),
(166, 'גן יבנה', 'Gan Yavne'),
(167, 'עין החורש', 'En Hahoresh'),
(168, 'כפר יונה', 'Kefar Yona'),
(170, 'כפר יעבץ', 'Kefar Ya''bez'),
(171, 'פרדסיה', 'Pardesiyya'),
(173, 'גבעת חיים (מאוחד)', NULL),
(174, 'נטעים', 'Neta''im'),
(175, 'אביחיל', 'Avihayil'),
(176, 'אפיקים', 'Afiqim'),
(177, 'כפר ביל"ו', 'Kefar Bilu'),
(178, 'רמת יוחנן', 'Ramat Yohanan'),
(182, 'אבן יהודה', 'Even Yehuda'),
(183, 'ירקונה', 'Yarqona'),
(184, 'רמת הכובש', 'Ramat Hakovesh'),
(186, 'נעורים', 'Ne''urim'),
(187, 'כפר הס', 'Kefar Hess'),
(188, 'אשדות יעקב (מאוחד)', NULL),
(189, 'כפר פינס', 'Kefar Pines'),
(190, 'כפר ויתקין', 'Kefar Vitkin'),
(191, 'הדר עם', 'Hadar Am'),
(192, 'כפר החורש', 'Kefar Hahoresh'),
(193, 'כפר חיים', 'Kefar Hayyim'),
(194, 'משמר השרון', 'Mishmar Hasharon'),
(195, 'קדימה-צורן', 'Qadima-Zoran'),
(196, 'גיבתון', 'Gibbeton'),
(197, 'מעברות', 'Ma''barot'),
(198, 'צופית', 'Zofit'),
(199, 'אשדות יעקב (איחוד)', NULL),
(200, 'בית ינאי', 'Bet Yannay'),
(202, 'בית עובד', 'Bet Oved'),
(204, 'אלישיב', 'Elyashiv'),
(205, 'חגלה', 'Hogla'),
(206, 'רמות השבים', 'Ramot Hashavim'),
(207, 'גבעת ח"ן', 'Giv''at Hen'),
(208, 'מוצא עילית', 'Moza Illit'),
(212, 'בית צבי', 'Bet Zevi'),
(213, 'משמרות', 'Mishmarot'),
(217, 'כפר הרא"ה', 'Kefar Haro''e'),
(218, 'גני עם', 'Ganne Am'),
(219, 'חיבת ציון', 'Hibbat Ziyyon'),
(220, 'כפר ביאליק', 'Kefar Bialik'),
(223, 'עין עירון', 'En Iron'),
(224, 'שושנת העמקים', 'Shoshannat Haamaqim'),
(225, 'גן השומרון', 'Gan Hashomeron'),
(229, 'גני תקווה', 'Ganne Tiqwa'),
(230, 'מעש', 'Ma''as'),
(232, 'שפיים', 'Shefayim'),
(233, 'כפר ידידיה', 'Yedidya'),
(234, 'ביצרון', 'Bizzaron'),
(235, 'חבצלת השרון', 'Havazzelet Hasharon'),
(237, 'שער העמקים', 'Sha''ar Haamaqim'),
(239, 'גן חיים', 'Gan Hayyim'),
(240, 'יקנעם עילית', 'Yoqne''am Illit'),
(241, 'יקנעם (מושבה)', 'Yoqne''am (Moshava)'),
(242, 'בית השיטה', 'Bet Hashitta'),
(246, 'נתיבות', 'Netivot'),
(247, 'רשפון', 'Rishpon'),
(248, 'בית שערים', 'Bet She''arim'),
(249, 'כפר סירקין', 'Kefar Sirkin'),
(250, 'הזורע', 'Hazorea'),
(252, 'ביתן אהרן', 'Bitan Aharon'),
(253, 'חולתה', 'Hulata'),
(254, 'כפר המכבי', 'Kefar Hamakkabi'),
(255, 'כפר חיטים', 'Kefar Hittim'),
(256, 'ניר דוד (תל עמל)', NULL),
(257, 'נופך', 'Nofekh'),
(259, 'שדה נחום', 'Sede Nahum'),
(262, 'גינוסר', 'Ginnosar'),
(263, 'מסדה', 'Massada'),
(264, 'שער הגולן', 'Sha''ar Hagolan'),
(265, 'בית יוסף', 'Bet Yosef'),
(267, 'כפר שמריהו', 'Kefar Shemaryahu'),
(268, 'טירת צבי', 'Tirat Zevi'),
(269, 'מולדת', 'Moledet'),
(270, 'עין השופט', 'En Hashofet'),
(272, 'מעוז חיים', 'Ma''oz Hayyim'),
(273, 'עין גב', 'En Gev'),
(274, 'כפר מנחם', 'Kefar Menahem'),
(276, 'צור משה', 'Zur Moshe'),
(278, 'אושה', 'Usha'),
(280, 'חניתה', 'Hanita'),
(281, 'פקיעין חדשה', 'Peqi''in Hadasha'),
(282, 'שבי ציון', 'Shave Ziyyon'),
(284, 'שדה ורבורג', 'Sede Warburg'),
(285, 'אלונים', 'Allonim'),
(286, 'מעלה החמישה', 'Ma''ale Hahamisha'),
(287, 'תל יצחק', 'Tel Yizhaq'),
(288, 'בית יהושע', 'Bet Yehoshua'),
(289, 'עין המפרץ', 'En Hamifraz'),
(290, 'מעין צבי', 'Ma''yan Zevi'),
(292, 'שרונה', 'Sharona'),
(293, 'שדה יואב', 'Sede Yo''av'),
(294, 'אילון', 'Elon'),
(295, 'כפר רופין', 'Kefar Ruppin'),
(296, 'נווה איתן', 'Newe Etan'),
(297, 'כפר מסריק', 'Kefar Masaryk'),
(298, 'מסילות', 'Mesillot'),
(300, 'דליה', 'Daliyya'),
(301, 'בית עוזיאל', 'Bet Uzzi''el'),
(302, 'דפנה', 'Dafna'),
(303, 'דן', 'Dan'),
(304, 'שדה אליהו', 'Sede Eliyyahu'),
(305, 'גשר', 'Gesher'),
(306, 'שדמות דבורה', 'Shadmot Devora'),
(307, 'הזורעים', 'Hazore''im'),
(308, 'מחניים', 'Mahanayim'),
(309, 'נהורה', 'Nehora'),
(310, 'כפר גליקסון', 'Kefar Glikson'),
(311, 'גן שורק', 'Gan Soreq'),
(312, 'נווה ים', 'Newe Yam'),
(313, 'אפק', 'Afeq'),
(315, 'נגבה', 'Negba'),
(316, 'כפר נטר', 'Kefar Netter'),
(317, 'בית אורן', 'Bet Oren'),
(318, 'עמיעוז', 'Ammi''oz'),
(319, 'עמיר', 'Amir'),
(320, 'כפר ורבורג', 'Kefar Warburg'),
(322, 'בית הלל', 'Bet Hillel'),
(324, 'שאר ישוב', 'She''ar Yashuv'),
(325, 'מצובה', 'Mazzuva'),
(326, 'בית יצחק-שער חפר', NULL),
(327, 'שדות ים', 'Sedot Yam'),
(328, 'עזוז', 'Ezuz'),
(329, 'שדה נחמיה', 'Sede Nehemya'),
(330, 'אלומות', 'Alummot'),
(331, 'ניר צבי', 'Nir Zevi'),
(334, 'קבוצת יבנה', 'Qevuzat Yavne'),
(335, 'רמת השופט', 'Ramat Hashofet'),
(336, 'דורות', 'Dorot'),
(338, 'איבים', 'Ibbim'),
(339, 'רמת צבי', 'Ramat Zevi'),
(340, 'גת (קיבוץ)', 'Gat (Qibbuz)'),
(342, 'גברעם', 'Gevar''am'),
(343, 'חמדיה', 'Hamadya'),
(344, 'מענית', 'Ma''anit'),
(345, 'כפר סאלד', 'Kefar Szold'),
(346, 'גליל ים', 'Gelil Yam'),
(347, 'מנרה', 'Mennara'),
(348, 'ניר עם', 'Nir Am'),
(351, 'ניצן', 'Nizzan'),
(352, 'גבולות', 'Gevulot'),
(353, 'בית זיד', 'Bet Zeid'),
(354, 'רביבים', 'Revivim'),
(355, 'חורשים', 'Horeshim'),
(356, 'הגושרים', 'Hagosherim'),
(357, 'כפר בלום', 'Kefar Blum'),
(358, 'יד מרדכי', 'Yad Mordekhay'),
(359, 'ניצנים', 'Nizzanim'),
(360, 'גבעת ניל"י', 'Giv''at Nili'),
(362, 'רוחמה', 'Ruhama'),
(363, 'חפץ חיים', 'Hafez Hayyim'),
(364, 'כפר אוריה', 'Kefar Uriyya'),
(365, 'בית קשת', 'Bet Qeshet'),
(366, 'שמיר', 'Shamir'),
(367, 'עין העמק', 'En Haemeq'),
(368, 'ביריה', 'Biriyya'),
(369, 'גלעד (אבן יצחק)', 'Even Yizhaq (Gal''ed)'),
(370, 'גזר', 'Gezer'),
(371, 'כדורי', 'Kadoorie'),
(372, 'רמות נפתלי', 'Ramot Naftali'),
(373, 'בית הלוי', 'Bet Halevi'),
(374, 'חוקוק', 'Huqoq'),
(375, 'מגל', 'Maggal'),
(376, 'עברון', 'Evron'),
(377, 'המעפיל', 'Hama''pil'),
(378, 'משגב עם', 'Misgav Am'),
(379, 'גאולים', 'Ge''ulim'),
(380, 'להבות הבשן', 'Lahavot Habashan'),
(382, 'מכמורת', 'Mikhmoret'),
(383, 'עין הנצי"ב', 'En Hanaziv'),
(385, 'עמיעד', 'Ammi''ad'),
(386, 'בני דרור', 'Bene Deror'),
(387, 'כפר מונש', 'Kefar Monash'),
(388, 'כפר קיש', 'Kefar Kish'),
(389, 'בצרה', 'Bazra'),
(390, 'רגבה', 'Regba'),
(392, 'קדמה', 'Qedma'),
(393, 'גלאון', 'Gal''on'),
(394, 'שובל', 'Shoval'),
(395, 'משמר הנגב', 'Mishmar Hanegev'),
(396, 'נבטים', 'Nevatim'),
(397, 'חצרים', 'Hazerim'),
(398, 'שרשרת', 'Sharsheret'),
(399, 'בארי', 'Be''eri'),
(400, 'אבן שמואל', 'Even Shemu''el'),
(402, 'ניר יצחק', 'Nir Yizhaq'),
(403, 'אורים', 'Urim'),
(405, 'נווה אילן', 'Newe Ilan'),
(406, 'חצור-אשדוד', 'Hazor-Ashdod'),
(407, 'דברת', 'Daverat'),
(408, 'נאות מרדכי', 'Ne''ot Mordekhay'),
(409, 'יחיעם', 'Yehi''am'),
(412, 'קרית שלמה', 'Qiryat Shelomo'),
(413, 'צאלים', 'Ze''elim'),
(414, 'קלחים', 'Qelahim'),
(415, 'שוקדה', 'Shoqeda'),
(416, 'מעין ברוך', 'Ma''yan Barukh'),
(417, 'יקום', 'Yaqum'),
(418, 'בני ציון', 'Bene Ziyyon'),
(419, 'סעד', 'Sa''ad'),
(421, 'משאבי שדה', 'Mash''abbe Sade'),
(422, 'חרב לאת', 'Herev Le''et'),
(423, 'העוגן', 'Haogen'),
(424, 'גבים', 'Gevim'),
(425, 'משמרת', 'Mishmeret'),
(426, 'עין כרמל', 'En Karmel'),
(427, 'כפר גלים', 'Kefar Gallim'),
(428, 'ברור חיל', 'Beror Hayil'),
(429, 'אלוני אבא', 'Allone Abba'),
(430, 'בית לחם הגלילית', 'Bet Lehem Hagelilit'),
(431, 'דלתון', 'Dalton'),
(432, 'שמרת', 'Shamerat'),
(433, 'נחשולים', 'Nahsholim'),
(434, 'החותרים', 'Hahoterim'),
(435, 'נצר סרני', 'Nezer Sereni'),
(436, 'עין דור', 'En Dor'),
(437, 'רשפים', 'Reshafim'),
(439, 'שלוחות', 'Sheluhot'),
(440, 'יסודות', 'Yesodot'),
(442, 'גדעונה', 'Gid''ona'),
(443, 'כפר הנשיא', 'Kefar Hanasi'),
(444, 'רגבים', 'Regavim'),
(445, 'רמות מנשה', 'Ramot Menashe'),
(446, 'אודים', 'Udim'),
(447, 'נורדיה', 'Nordiyya'),
(448, 'בני עטרות', 'Bene Atarot'),
(449, 'נחלים', 'Nehalim'),
(450, 'בארות יצחק', 'Be''erot Yizhaq'),
(452, 'יזרעאל', 'Yizre''el'),
(453, 'יפתח', 'Yiftah'),
(454, 'סער', 'Sa''ar'),
(456, 'שורש', 'Shoresh'),
(457, 'גזית', 'Gazit'),
(460, 'רמת רזיאל', 'Ramat Razi''el'),
(462, 'טל שחר', 'Tal Shahar'),
(463, 'געתון', 'Ga''ton'),
(464, 'הראל', 'Har''el'),
(465, 'צובה', 'Zova'),
(466, 'בית דגן', 'Bet Dagan'),
(469, 'קרית עקרון', 'Qiryat Eqron'),
(472, 'אבו גוש', 'Abu Ghosh'),
(473, 'אבו סנאן', 'Abu Sinan'),
(475, 'דחי', 'Dahi'),
(478, 'אכסאל', 'Iksal'),
(480, 'בית ג''ן', 'Beit Jann'),
(481, 'מגאר', 'Mughar'),
(482, 'בועיינה-נוג''ידאת', 'Bu''eine-Nujeidat'),
(483, 'בענה', 'Bi Ne'),
(485, 'ג''ולס', 'Julis'),
(487, 'ג''ש (גוש חלב)', 'Jish (Gush Halav)'),
(489, 'דבוריה', 'Dabburye'),
(490, 'דייר אל-אסד', 'Deir Al-Asad'),
(492, 'דייר חנא', 'Deir Hanna'),
(493, 'דייר ראפאת', 'Deir Rafat'),
(494, 'דאלית אל-כרמל', 'Daliyat Al-Karmel'),
(496, 'חורפיש', 'Hurfeish'),
(497, 'טייבה (בעמק)', 'Tayibe (Baemeq)'),
(498, 'טורעאן', 'Tur''an'),
(499, 'יפיע', 'Yafi'),
(502, 'ירכא', 'Yirka'),
(504, 'כאבול', 'Kabul'),
(505, 'כאוכב אבו אל-היג''א', 'Kaokab Abu Al-Hija'),
(507, 'כפר יאסיף', 'Kafar Yasif'),
(508, 'כפר כמא', 'Kafar Kama'),
(509, 'כפר כנא', 'Kafar Kanna'),
(510, 'כפר מנדא', 'Kafar Manda'),
(511, 'עילוט', 'Ilut'),
(512, 'כפר מצר', 'Kafar Misr'),
(514, 'עין ראפה', 'Ein Rafa'),
(516, 'מג''ד אל-כרום', 'Majd Al-Kurum'),
(517, 'מזרעה', 'Mazra''a'),
(518, 'מעיליא', 'Mi''elya'),
(520, 'משהד', 'Meshhed'),
(521, 'עין נקובא', 'Ein Naqquba'),
(522, 'נחף', 'Nahef'),
(523, 'ניין', 'Nein'),
(524, 'נאעורה', 'Na''ura'),
(525, 'סאג''ור', 'Sajur'),
(526, 'סולם', 'Sulam'),
(527, 'שזור', 'Shezor'),
(528, 'עוזייר', 'Uzeir'),
(529, 'אעבלין', 'I''billin'),
(530, 'עיילבון', 'Eilabun'),
(531, 'עראבה', 'Arrabe'),
(532, 'עין מאהל', 'Ein Mahel'),
(534, 'עספיא', 'Isifya'),
(535, 'פסוטה', 'Fassuta'),
(536, 'פקיעין (בוקייעה)', 'Peqi''in (Buqei''a)'),
(537, 'פוריידיס', 'Fureidis'),
(538, 'שעב', 'Sha''ab'),
(539, 'רומאנה', 'Rummane'),
(540, 'ריחאניה', 'Reihaniyye'),
(541, 'ג''סר א-זרקא', 'Jisr Az-Zarqa'),
(542, 'ריינה', 'Reine'),
(543, 'ראמה', 'Rame'),
(546, 'עין אל-אסד', 'Ein Al-Asad'),
(547, 'טמרה (יזרעאל)', 'Tamra (Yizre''el)'),
(549, 'גנות הדר', 'Gannot Hadar'),
(553, 'ניר בנים', 'Nir Banim'),
(555, 'שדמה', 'Shedema'),
(559, 'בוסתן הגליל', 'Bustan Hagalil'),
(562, 'בית אלעזרי', 'Bet El''azari'),
(563, 'משמר דוד', 'Mishmar Dawid'),
(564, 'רבדים', 'Revadim'),
(565, 'אזור', 'Azor'),
(566, 'גבעת שמש', 'Giv''at Shemesh'),
(567, 'צרעה', 'Zor''a'),
(570, 'מעונה', 'Me''ona'),
(571, 'בית גמליאל', 'Bet Gamli''el'),
(572, 'בית העמק', 'Bet Haemeq'),
(573, 'מבקיעים', 'Mavqi''im'),
(574, 'גשר הזיו', 'Gesher Haziw'),
(575, 'יסעור', 'Yas''ur'),
(576, 'כברי', 'Kabri'),
(577, 'יד בנימין', 'Yad Binyamin'),
(578, 'סאסא', 'Sasa'),
(579, 'כפר ראש הנקרה', 'Kefar Rosh Haniqra'),
(580, 'כרם מהר"ל', 'Kerem Maharal'),
(582, 'כפר הנגיד', 'Kefar Hanagid'),
(584, 'זיקים', 'Ziqim'),
(585, 'לביא', 'Lavi'),
(586, 'מגידו', 'Megiddo'),
(587, 'סביון', 'Savyon'),
(588, 'בני ראם', 'Bene Re''em'),
(589, 'בצת', 'Bezet'),
(590, 'נווה אור', 'Newe Ur'),
(591, 'עשרת', 'Aseret'),
(592, 'בני דרום', 'Bene Darom'),
(593, 'ערוגות', 'Arugot'),
(594, 'צפריה', 'Zafriyya'),
(595, 'לוחמי הגיטאות', 'Lohame Hageta''ot'),
(596, 'מלכיה', 'Malkiyya'),
(597, 'פלמחים', 'Palmahim'),
(598, 'בית קמה', 'Bet Qama'),
(599, 'פרוד', 'Parod'),
(602, 'נירים', 'Nirim'),
(603, 'אלקוש', 'Elqosh'),
(604, 'בית עריף', 'Bet Arif'),
(605, 'כפר שמאי', 'Kefar Shammay'),
(606, 'מזור', 'Mazor'),
(607, 'מירון', 'Meron'),
(609, 'כפר חושן', 'Kefar Hoshen'),
(610, 'סתריה', 'Sitriyya'),
(612, 'צרופה', 'Zerufa'),
(613, 'ציפורי', 'Zippori'),
(614, 'שומרה', 'Shomera'),
(615, 'קדרון', 'Qidron'),
(616, 'רינתיה', 'Rinnatya'),
(617, 'ברקאי', 'Barqay'),
(618, 'חדיד', 'Hadid'),
(619, 'בית גוברין', 'Bet Guvrin'),
(620, 'משואות יצחק', 'Massuot Yizhaq'),
(622, 'עין צורים', 'En Zurim'),
(623, 'יראון', 'Yir''on'),
(627, 'ג''לג''וליה', 'Jaljulye'),
(628, 'ג''ת', 'Jaat'),
(633, 'כפר ברא', 'Kafar Bara'),
(634, 'כפר קאסם', 'Kafar Qasem'),
(635, 'מוקייבלה', 'Muqeible'),
(636, 'צנדלה', 'Sandala'),
(637, 'ערערה', 'Ar''ara'),
(638, 'קלנסווה', 'Qalansawe'),
(648, 'מצר', 'Mezer'),
(649, 'מייסר', 'Meiser'),
(652, 'אבטין', 'Ibtin'),
(654, 'כפר קרע', 'Kafar Qara'),
(658, 'שייח'' דנון', 'Sheikh Dannun'),
(661, 'שער אפרים', 'Sha''ar Efrayim'),
(662, 'חוסן', 'Hosen'),
(663, 'טירת יהודה', 'Tirat Yehuda'),
(664, 'כרם בן זמרה', 'Kerem Ben Zimra'),
(665, 'תקומה', 'Tequma'),
(666, 'עומר', 'Omer'),
(667, 'ברעם', 'Bar''am'),
(668, 'מפלסים', 'Mefallesim'),
(670, 'משמר איילון', 'Mishmar Ayyalon'),
(672, 'בית נקופה', 'Bet Neqofa'),
(673, 'כפר טרומן', 'Kefar Truman'),
(674, 'לימן', 'Liman'),
(675, 'הבונים', 'Habonim'),
(676, 'עין השלושה', 'En Hashelosha'),
(677, 'הסוללים', 'Hasolelim'),
(678, 'מעגן', 'Ma''agan'),
(679, 'אביאל', 'Avi''el'),
(680, 'אומץ', 'Omez'),
(681, 'גבעת שמואל', 'Giv''at Shemu''el'),
(682, 'אליקים', 'Elyaqim'),
(683, 'גבע כרמל', 'Geva Karmel'),
(684, 'היוגב', 'Hayogev'),
(685, 'בניה', 'Benaya'),
(686, 'נווה ימין', 'Newe Yamin'),
(687, 'עין איילה', 'En Ayyala'),
(688, 'עלמה', 'Alma'),
(689, 'מגדים', 'Megadim'),
(690, 'כפר אחים', 'Kefar Ahim'),
(692, 'שפיר', 'Shafir'),
(693, 'נתיב הל"ה', 'Netiv Halamed-He'),
(694, 'מעגן מיכאל', 'Ma''agan Mikha''el'),
(695, 'מגן', 'Magen'),
(696, 'כפר חב"ד', 'Kefar Habad'),
(697, 'בארותיים', 'Be''erotayim'),
(698, 'בורגתה', 'Burgeta'),
(699, 'ניר ישראל', 'Nir Yisra''el'),
(700, 'חצב', 'Hazav'),
(701, 'ארבל', 'Arbel'),
(702, 'האון', 'Haon'),
(703, 'גבעת עוז', 'Giv''at Oz'),
(705, 'נחשונים', 'Nahshonim'),
(706, 'גיאה', 'Ge''a'),
(707, 'כפר דניאל', 'Kefar Daniyyel'),
(708, 'עמקה', 'Amqa'),
(709, 'תפרח', 'Tifrah'),
(710, 'בית זית', 'Bet Zayit'),
(711, 'עזריה', 'Azarya'),
(712, 'בן עמי', 'Ben Ammi'),
(713, 'רעים', 'Re''im'),
(714, 'ארז', 'Erez'),
(715, 'להבות חביבה', 'Lahavot Haviva'),
(716, 'אייל', 'Eyal'),
(717, 'חגור', 'Hagor'),
(718, 'ירחיב', 'Yarhiv'),
(719, 'תל קציר', 'Tel Qazir'),
(720, 'ניר גלים', 'Nir Gallim'),
(721, 'שדה אילן', 'Sede Ilan'),
(722, 'מגשימים', 'Magshimim'),
(723, 'בית הגדי', 'Bet Hagaddi'),
(726, 'הודיה', 'Hodiyya'),
(727, 'תלמי יחיאל', 'Talme Yehi''el'),
(729, 'משמר השבעה', 'Mishmar Hashiv''a'),
(730, 'אליפלט', 'Elifelet'),
(731, 'מישר', 'Meshar'),
(732, 'משמר הירדן', 'Mishmar Hayarden'),
(734, 'גן יאשיה', 'Gan Yoshiyya'),
(735, 'רמות מאיר', 'Ramot Me''ir'),
(736, 'גילת', 'Gilat'),
(737, 'עולש', 'Olesh'),
(738, 'דור', 'Dor'),
(739, 'שדה עוזיהו', 'Sede Uzziyyahu'),
(740, 'אשתאול', 'Eshta''ol'),
(741, 'שואבה', 'Sho''eva'),
(742, 'מסילת ציון', 'Mesillat Ziyyon'),
(743, 'כפר שמואל', 'Kefar Shemu''el'),
(744, 'תלמי יפה', 'Talme Yafe'),
(745, 'גמזו', 'Gimzo'),
(746, 'ברכיה', 'Berekhya'),
(747, 'בית שקמה', 'Bet Shiqma'),
(748, 'מסלול', 'Maslul'),
(749, 'פטיש', 'Pattish'),
(750, 'פדויים', 'Peduyim'),
(751, 'בית מאיר', 'Bet Me''ir'),
(752, 'תעוז', 'Ta''oz'),
(753, 'ינוב', 'Yanuv'),
(755, 'גורן', 'Goren'),
(756, 'בית עזרא', 'Bet Ezra'),
(757, 'מצליח', 'Mazliah'),
(758, 'יד חנה', 'Yad Hanna'),
(759, 'יציץ', 'Yaziz'),
(760, 'בן זכאי', 'Ben Zakkay'),
(761, 'שובה', 'Shuva'),
(762, 'בטחה', 'Bitha'),
(763, 'שתולים', 'Shetulim'),
(764, 'כפר מרדכי', 'Kefar Mordekhay'),
(765, 'משגב דב', 'Misgav Dov'),
(766, 'קוממיות', 'Qomemiyyut'),
(767, 'פורת', 'Porat'),
(768, 'כרמיה', 'Karmiyya'),
(769, 'ניר עציון', 'Nir Ezyon'),
(771, 'מבוא ביתר', 'Mevo Betar'),
(772, 'אמונים', 'Emunim'),
(773, 'עמיקם', 'Ammiqam'),
(774, 'צוריאל', 'Zuri''el'),
(775, 'יד נתן', 'Yad Natan'),
(776, 'מחסיה', 'Mahseya'),
(777, 'נחשון', 'Nahshon'),
(778, 'תרום', 'Tarum'),
(779, 'עמינדב', 'Amminadav'),
(780, 'אורה', 'Ora'),
(783, 'אבן ספיר', 'Even Sappir'),
(784, 'בית נחמיה', 'Bet Nehemya'),
(785, 'אחיהוד', 'Ahihud'),
(786, 'כפר זיתים', 'Kefar Zetim'),
(787, 'גבעת יערים', 'Giv''at Ye''arim'),
(788, 'זיתן', 'Zetan'),
(789, 'רנן', 'Rannen'),
(791, 'משען', 'Mash''en'),
(792, 'נתיב השיירה', 'Netiv Hashayyara'),
(793, 'גבעתי', 'Giv''ati'),
(794, 'עגור', 'Agur'),
(795, 'יערה', 'Ya''ara'),
(796, 'צלפון', 'Zelafon'),
(797, 'אחיעזר', 'Ahi''ezer'),
(798, 'יגל', 'Yagel'),
(799, 'זכריה', 'Zekharya'),
(800, 'בית חנניה', 'Bet Hananya'),
(801, 'חמד', 'Hemed'),
(802, 'גבעת כ"ח', 'Giv''at Koah'),
(803, 'יושיביה', 'Yoshivya'),
(804, 'אחיסמך', 'Ahisamakh'),
(805, 'ישעי', 'Yish''i'),
(806, 'עין יהב', 'En Yahav'),
(807, 'חניאל', 'Hanni''el'),
(808, 'ניר אליהו', 'Nir Eliyyahu'),
(809, 'נחם', 'Naham'),
(810, 'עופר', 'Ofer'),
(811, 'יכיני', 'Yakhini'),
(812, 'שלומי', 'Shelomi'),
(813, 'עין יעקב', 'En Ya''aqov'),
(814, 'תלמים', 'Telamim'),
(815, 'זבדיאל', 'Zavdi''el'),
(816, 'זנוח', 'Zanoah'),
(817, 'עזריקם', 'Azriqam'),
(818, 'זרחיה', 'Zerahya'),
(819, 'אביגדור', 'Avigedor'),
(820, 'חלץ', 'Helez'),
(821, 'אחוזם', 'Ahuzzam'),
(822, 'מטע', 'Matta'),
(823, 'בר גיורא', 'Bar Giyyora'),
(824, 'כוכב מיכאל', 'Kokhav Mikha''el'),
(825, 'נס הרים', 'Nes Harim'),
(826, 'עוזה', 'Uza'),
(827, 'נווה מבטח', 'Newe Mivtah'),
(828, 'ישרש', 'Yashresh'),
(829, 'מבטחים', 'Mivtahim'),
(831, 'ירוחם', 'Yeroham'),
(833, 'נורית', 'Nurit'),
(836, 'גנות', 'Gannot'),
(837, 'עזריאל', 'Azri''el'),
(838, 'פדיה', 'Pedaya'),
(839, 'פתחיה', 'Petahya'),
(840, 'כיסופים', 'Kissufim'),
(841, 'אלישמע', 'Elishama'),
(842, 'געש', 'Ga''ash'),
(843, 'מרגליות', 'Margaliyyot'),
(844, 'נחל עוז', 'Nahal Oz'),
(845, 'כפר עזה', 'Kefar Azza'),
(846, 'שפר', 'Shefer'),
(848, 'בית רבן', 'Bet Rabban'),
(849, 'דביר', 'Dvir'),
(850, 'אחיטוב', 'Ahituv'),
(851, 'ניצני עוז', 'Nizzane Oz'),
(852, 'גונן', 'Gonen'),
(853, 'גאליה', 'Ge''alya'),
(854, 'רחוב', 'Rehov'),
(856, 'שעלבים', 'Sha''alvim'),
(857, 'כפר אביב', 'Kefar Aviv'),
(858, 'נווה ירק', 'Newe Yaraq'),
(859, 'כסלון', 'Kesalon'),
(861, 'שדה אליעזר', 'Sede Eli''ezer'),
(862, 'גני יוחנן', 'Ganne Yohanan'),
(863, 'גינתון', 'Ginnaton'),
(864, 'בקוע', 'Beqoa'),
(865, 'שיבולים', 'Shibbolim'),
(866, 'יטבתה', 'Yotvata'),
(868, 'אלוני יצחק', 'Allone Yizhaq'),
(870, 'גבעת השלושה', 'Giv''at Hashelosha'),
(871, 'עינת', 'Enat'),
(872, 'גאולי תימן', 'Ge''ule Teman'),
(873, 'שלווה', 'Shalwa'),
(874, 'מגדל העמק', 'Migdal Haemeq'),
(875, 'כפר עבודה', 'Kefar Avoda'),
(877, 'בית חירות', 'Bet Herut'),
(880, 'עין שריד', 'En Sarid'),
(882, 'אורנים', 'Oranim'),
(885, 'שדה בוקר', 'Sede Boqer'),
(886, 'איתנים', 'Etanim'),
(888, 'כפר הרי"ף', 'Kefar Harif'),
(889, 'כפר חסידים ב''', 'Kefar Hasidim Bet'),
(890, 'כפר הנוער הדתי', NULL),
(892, 'עבדון', 'Avdon'),
(897, 'מדרשת רופין', 'Midreshet Ruppin'),
(913, 'שבלי - אום אל-גנם', 'Shibli'),
(916, 'ישע', 'Yesha'),
(917, 'עצמון שגב', 'Atsmon-Segev'),
(919, 'גבעת ישעיהו', 'Giv''at Yesha''yahu'),
(921, 'שער מנשה', 'Sha''ar Menashe'),
(922, 'רכסים', 'Rekhasim'),
(926, 'נווה אבות', 'Newe Avot'),
(932, 'אבו עמרה (שבט)', 'Abu Amre'),
(935, 'אבו סריחאן (שבט)', 'Abu Sureihan'),
(939, 'מסעודין אל-עזאזמה', 'Mas''udin Al-''Azazme'),
(942, 'סואעד (חמירה)', 'Sawa''id (Humayra)'),
(944, 'בסמת טבעון', 'Basmat Tab''un'),
(948, 'חוג''ייראת (ד''הרה)', 'Hujeirat (Dahra)'),
(956, 'הוזייל (שבט)', 'Huzayyel'),
(957, 'עוקבי (בנו עוקבה)', 'Uqbi (Banu Uqba)'),
(958, 'אבו עבדון (שבט)', 'Abu Abdun'),
(959, 'אפיניש (שבט)', 'Afeinish'),
(960, 'אסד (שבט)', 'Asad'),
(961, 'אבו רוקייק (שבט)', 'Abu Ruqayyeq'),
(962, 'טובא-זנגריה', 'Tuba-Zangariyye'),
(963, 'אעצם (שבט)', 'A''sam'),
(964, 'קודייראת א-צאנע (שבט)', 'Qudeirat As-Sani'),
(965, 'אטרש (שבט)', 'Atrash'),
(966, 'אבו רובייעה (שבט)', 'Abu Rubei''a'),
(967, 'אבו ג''ווייעד (שבט)', 'Abu Juwei''id'),
(968, 'אבו קורינאת (שבט)', 'Abu Qureinat'),
(969, 'עטאוונה (שבט)', 'Atawne'),
(970, 'תראבין א-צאנע (שבט)', 'Tarabin As-Sani'),
(972, 'קוואעין (שבט)', 'Qawa''in'),
(975, 'זרזיר', 'Zarzir'),
(976, 'ג''נאביב (שבט)', 'Junnabib'),
(978, 'כעביה-טבאש-חג''אג''רה', NULL),
(986, 'ח''ואלד (שבט)', 'Khawaled'),
(989, 'סואעד (כמאנה) (שבט)', 'Sawa''id (Kamane)'),
(990, 'ראס עלי', 'Ras Ali'),
(993, 'חמאם', 'Hamam'),
(994, 'מנשית זבדה', 'Manshiyyet Zabda'),
(997, 'רומת הייב', 'Rumat Heib'),
(998, 'ביר אל-מכסור', 'Bir El-Maksur'),
(1015, 'מבשרת ציון', 'Mevasseret Ziyyon'),
(1020, 'אור עקיבא', 'Or Aqiva'),
(1024, 'חרוצים', 'Haruzim'),
(1031, 'שדרות', 'Sederot'),
(1034, 'קרית מלאכי', 'Qiryat Mal''akhi'),
(1041, 'נצאצרה (שבט)', 'Nasasra'),
(1042, 'אבו עמאר (שבט)', 'Abu Ammar'),
(1043, 'גיזו', 'Gizo'),
(1044, 'יעף', 'Ye''af'),
(1045, 'שתולה', 'Shetula'),
(1046, 'אוהד', 'Ohad'),
(1047, 'חזון', 'Hazon'),
(1050, 'בית חשמונאי', 'Bet Hashmonay'),
(1051, 'תלמי אליהו', 'Talme Eliyyahu'),
(1052, 'קטורה', 'Qetura'),
(1053, 'עין חצבה', 'En Hazeva'),
(1054, 'תל שבע', 'Tel Sheva'),
(1056, 'עין כרם-בי"ס חקלאי', NULL),
(1057, 'נווה זוהר', 'Newe Zohar'),
(1058, 'שדה ניצן', 'Sede Nizzan'),
(1059, 'כסיפה', 'Kuseife'),
(1060, 'לקיה', 'Laqye'),
(1061, 'נוף הגליל', 'Nof Hagalil'),
(1063, 'מעלות-תרשיחא', 'Ma''alot-Tarshiha'),
(1064, 'אמירים', 'Amirim'),
(1065, 'זמרת', 'Zimrat'),
(1066, 'בני עי"ש', 'Bene Ayish'),
(1067, 'דוב"ב', 'Dovev'),
(1068, 'אדמית', 'Adamit'),
(1069, 'רם-און', 'Ram-On'),
(1070, 'אביעזר', 'Avi''ezer'),
(1071, 'נווה מיכאל', 'Newe Mikha''el'),
(1072, 'גן הדרום', 'Gan Hadarom'),
(1076, 'בית ברל', 'Bet Berl'),
(1077, 'גבעת שפירא', 'Giv''at Shappira'),
(1079, 'צפרירים', 'Zafririm'),
(1080, 'מבועים', 'Mabbu''im'),
(1081, 'אבן מנחם', 'Even Menahem'),
(1082, 'מעגלים', 'Ma''galim'),
(1083, 'תושיה', 'Tushiyya'),
(1084, 'בן שמן (כפר נוער)', 'Ben Shemen (K.no''ar)'),
(1085, 'כרם שלום', 'Kerem Shalom'),
(1094, 'כרם ביבנה (ישיבה)', 'Kerem Beyavne'),
(1095, 'כפר מימון', 'Kefar Maymon'),
(1098, 'מרכז שפירא', 'Merkaz Shappira'),
(1102, 'צוקי ים', NULL),
(1103, 'גני הדר', 'Ganne Hadar'),
(1104, 'פוריה - כפר עבודה', 'Poriyya-Kefar Avoda'),
(1105, 'פוריה - נווה עובד', 'Poriyya-Newe Oved'),
(1108, 'אומן', 'Omen'),
(1110, 'חבר', 'Hever'),
(1111, 'צופיה', 'Zofiyya'),
(1112, 'יודפת', 'Yodefat'),
(1113, 'צור הדסה', 'Zur Hadassa'),
(1114, 'שריגים (לי-און)', 'Li-On'),
(1115, 'אביבים', 'Avivim'),
(1117, 'יעל', 'Ya''el'),
(1123, 'אדרת', 'Adderet'),
(1124, 'נאות הכיכר', 'Ne''ot Hakikkar'),
(1125, 'אלמגור', 'Almagor'),
(1126, 'אילות', 'Elot'),
(1127, 'מעלה גלבוע', 'Ma''ale Gilboa'),
(1128, 'מי עמי', 'Me Ammi'),
(1129, 'גרופית', 'Gerofit'),
(1130, 'כפר רוזנואלד (זרעית)', NULL),
(1132, 'שניר', 'Senir'),
(1133, 'ורדון', 'Wardon'),
(1134, 'יד השמונה', 'Yad Hashemona'),
(1136, 'צוחר', 'Zohar'),
(1137, 'קרית יערים', 'Qiryat Ye''arim'),
(1138, 'יעד', 'Ya''ad'),
(1139, 'כרמיאל', 'Karmi''el'),
(1140, 'מדרשת בן גוריון', NULL),
(1141, 'מבוא מודיעים', 'Mevo Modi''im'),
(1143, 'נס עמים', 'Nes Ammim'),
(1144, 'ידידה', 'Yedida'),
(1145, 'אלומה', 'Alumma'),
(1146, 'עלומים', 'Alumim'),
(1147, 'נטועה', 'Netu''a'),
(1148, 'צור נתן', 'Zur Natan'),
(1149, 'עזר', 'Ezer'),
(1150, 'צופר', 'Zofar'),
(1151, 'פארן', 'Paran'),
(1152, 'אשלים', 'Ashalim'),
(1153, 'כישור', 'Kishor'),
(1154, 'מיטל', 'Metal'),
(1155, 'מגן שאול', 'Magen Sha''ul'),
(1156, 'סמר', 'Samar'),
(1157, 'אחווה', 'Ahawa'),
(1158, 'יהל', 'Yahel'),
(1160, 'שכניה', 'Shekhanya'),
(1161, 'רהט', 'Rahat'),
(1162, 'בית רימון', 'Bet Rimmon'),
(1163, 'מורן', 'Moran'),
(1165, 'שילת', 'Shilat'),
(1166, 'כפר רות', 'Kefar Rut'),
(1167, 'קיסריה', 'Qesariyya'),
(1169, 'הוואשלה (שבט)', 'Hawashla'),
(1170, 'סייד (שבט)', 'Sayyid'),
(1171, 'לוטם', 'Lotem'),
(1172, 'תובל', 'Tuval'),
(1173, 'לפידות', 'Lappidot'),
(1174, 'מנוף', 'Manof'),
(1175, 'עידן', 'Iddan'),
(1176, 'ספיר', 'Sappir'),
(1177, 'טללים', 'Telalim'),
(1178, 'מורשת', 'Moreshet'),
(1179, 'קורנית', 'Qoranit'),
(1180, 'צביה', 'Zviyya'),
(1181, 'טל-אל', 'Tal-El'),
(1182, 'אלון הגליל', 'Allon Hagalil'),
(1183, 'כליל', 'Kelil'),
(1184, 'מתת', 'Mattat'),
(1185, 'פלך', 'Pelekh'),
(1186, 'הושעיה', 'Hosha''aya'),
(1187, 'עיר אובות', 'Ir Ovot'),
(1188, 'אשחר', 'Eshhar'),
(1190, 'מצפה נטופה', 'Mizpe Netofa'),
(1191, 'בר יוחאי', 'Bar Yohay'),
(1192, 'ערערה-בנגב', 'Ar''ara-Banegev'),
(1195, 'ניצנה (קהילת חינוך)', NULL),
(1196, 'מחנה יתיר', 'Mahane Yattir'),
(1197, 'נאות סמדר', 'Shizzafon'),
(1198, 'כרמים', 'Keramim'),
(1199, 'עדי', 'Adi'),
(1200, 'מודיעין-מכבים-רעות', NULL),
(1201, 'כמון', 'Kammon'),
(1202, 'מכמנים', 'Mikhmannim'),
(1203, 'הררית', 'Hararit'),
(1204, 'גילון', 'Gilon'),
(1205, 'מנות', 'Manot'),
(1206, 'גיתה', 'Gitta'),
(1207, 'לבון', 'Lavon'),
(1208, 'הילה', 'Hilla'),
(1209, 'חרשים', 'Harashim'),
(1210, 'כחל', 'Kahal'),
(1211, 'קדרים', 'Qaddarim'),
(1212, 'עמוקה', 'Amuqqa'),
(1213, 'צבעון', 'Ziv''on'),
(1214, 'טפחות', 'Tefahot'),
(1219, 'גורנות הגליל', 'Gornot Hagalil'),
(1220, 'אבירים', 'Abbirim'),
(1221, 'צורית', 'Zurit'),
(1222, 'מצפה אבי"ב', 'Mizpe Aviv'),
(1223, 'שדי אברהם', 'Sede Avraham'),
(1224, 'כוכב יאיר-צור יגאל', 'Kochav Yair Tsur Yi'),
(1225, 'רביד', 'Ravid'),
(1226, 'יובלים', 'Yuvalim'),
(1227, 'יתד', 'Yated'),
(1228, 'רקפת', 'Raqefet'),
(1229, 'כלנית', 'Kallanit'),
(1230, 'לבנים', 'Livnim'),
(1231, 'פרי גן', 'Peri Gan'),
(1232, 'יבול', 'Yevul'),
(1233, 'שקף', 'Sheqef'),
(1234, 'קבועה (שבט)', 'Qabbo''a'),
(1235, 'שורשים', 'Shorashim'),
(1236, 'נירית', 'Nirit'),
(1237, 'תלמי יוסף', 'Talme Yosef'),
(1238, 'סופה', 'Sufa'),
(1239, 'חולית', 'Holit'),
(1240, 'עין הבשור', 'En Habesor'),
(1241, 'דקל', 'Deqel'),
(1242, 'נתיב העשרה', 'Netiv Haasara'),
(1243, 'קציר', 'Qazir'),
(1244, 'תמרת', 'Timrat'),
(1245, 'סלמה', 'Sallama'),
(1246, 'עראמשה', 'Aramsha'),
(1247, 'חריש', 'Harish'),
(1248, 'אליפז', 'Elifaz'),
(1249, 'הרדוף', 'Harduf'),
(1251, 'עין תמר', 'En Tamar'),
(1252, 'כורזים', 'Korazim'),
(1253, 'אמנון', 'Amnun'),
(1254, 'נטף', 'Nataf'),
(1255, 'לוטן', 'Lotan'),
(1256, 'אשרת', 'Asherat'),
(1257, 'חנתון', 'Hannaton'),
(1258, 'מסד', 'Massad'),
(1259, 'נווה שלום', 'Newe Shalom'),
(1260, 'רתמים', 'Retamim'),
(1261, 'הר עמשא', 'Har Amasa'),
(1262, 'צוקים', 'Mahane Bildad'),
(1263, 'כפר ורדים', 'Kefar Weradim'),
(1264, 'כרמי יוסף', 'Karme Yosef'),
(1265, 'שומריה', 'Shomeriyya'),
(1266, 'שחרות', 'Shaharut'),
(1267, 'שיטים', 'Nahal Shittim'),
(1268, 'מיתר', 'Metar'),
(1271, 'להבים', 'Lehavim'),
(1272, 'חלוץ', 'Haluz'),
(1274, 'גן נר', 'Gan Ner'),
(1275, 'אבטליון', 'Avtalyon'),
(1276, 'אשבל', 'Nahal Eshbal'),
(1278, 'באר מילכה', 'Be''er Milka'),
(1279, 'נווה חריף', 'Newe Harif'),
(1280, 'ניצני סיני', 'Nizzane Sinay'),
(1282, 'מירב', 'Merav'),
(1283, 'תל תאומים', 'Tel Te''omim'),
(1284, 'נופית', 'Nofit'),
(1285, 'כרכום', 'Karkom'),
(1286, 'שגב-שלום', 'Segev-Shalom'),
(1287, 'שני', 'Shani'),
(1288, 'גבעת אלה', 'Giv''at Ela'),
(1290, 'זמר', 'Zemer'),
(1291, 'כמהין', 'Kemehin'),
(1292, 'ג''דיידה-מכר', 'Judeide-Maker'),
(1293, 'גבעת אבני', 'Giv''at Avni'),
(1294, 'אור הגנוז', 'Or Haganuz'),
(1295, 'יאנוח-ג''ת', 'Yanuh-Jat'),
(1296, 'כסרא-סמיע', 'Kisra-Sumei'),
(1297, 'כפר חנניה', 'Kefar Hananya'),
(1298, 'אתגר', 'Etgar'),
(1303, 'חורה', 'Hura'),
(1304, 'שוהם', 'Shoham'),
(1309, 'אלעד', 'El''ad'),
(1310, 'לפיד', 'Lappid'),
(1311, 'אבשלום', 'Avshalom'),
(1313, 'פוריה עילית', 'Poriyya Illit'),
(1314, 'נווה זיו', 'Newe Ziv'),
(1315, 'מתן', 'Mattan'),
(1316, 'אל-עריאן', 'Al-Aryan'),
(1317, 'דמיידה', 'Demeide'),
(1318, 'מבואות ים', 'Mevo''ot Yam'),
(1319, 'בת חפר', 'Bat Hefer'),
(1320, 'עין חוד', 'Ein Hod'),
(1321, 'ח''ואלד', 'Khawaled'),
(1322, 'הודיות', 'Hodayot'),
(1323, 'בת הדר', 'Bat Hadar'),
(1324, 'ארסוף', 'Arsuf'),
(1325, 'כפר זוהרים', 'Kefar Zoharim'),
(1326, 'בסמ"ה', 'Basma'),
(1327, 'מעלה עירון', 'Ma''ale Iron'),
(1330, 'אחוזת ברק', 'Ahuzzat Baraq'),
(1331, 'כמאנה', NULL),
(1332, 'חוסנייה', 'Hussniyya'),
(1333, 'נוף איילון', 'Nof Ayyalon'),
(1334, 'ראס אל-עין', 'Ras Al-Ein'),
(1335, 'ערב אל נעים', 'Arrab Al Naim'),
(1336, 'אירוס', 'Irus'),
(1337, 'שמשית', 'Shimshit'),
(1338, 'כדיתה', 'Kaddita'),
(1339, 'אל-עזי', 'Al-Azy'),
(1340, 'מרחב עם', 'Merhav Am'),
(1341, 'רוח מדבר', 'Ruah Midbar'),
(1342, 'אבו קרינאת (יישוב)', 'Abu Qureinat'),
(1343, 'מכחול', 'Makchul'),
(1344, 'גבעות בר', 'Geva''ot Bar'),
(1345, 'צור יצחק', 'Zur Yizhaq'),
(1346, 'תראבין א-צאנע (ישוב)', 'Tarabin As-Sani'),
(1347, 'קצר א-סר', NULL),
(1348, 'ביר הדאג''', 'Bir Hadage'),
(1349, 'דריג''את', 'Derig''at'),
(1358, 'אום בטין', 'Umm Batin'),
(1359, 'אל סייד', 'Al Sayyid'),
(1360, 'סעוה', 'Sa''wa'),
(1361, 'בת חן', 'Bat Hen'),
(1362, 'גבעות עדן', 'Giv''ot Eden'),
(1363, 'בני נצרים', 'Bene Nezarim'),
(1364, 'שלומית', 'Shlomit'),
(1365, 'אליאב', 'Eliav'),
(1366, 'נווה', 'Nave'),
(1367, 'כחלה', 'Kochlea'),
(1368, 'בני דקלים', 'Bne Dkalim'),
(1369, 'נטע', 'Neta'),
(1370, 'מצפה אילן', 'Mitspe Ilan'),
(1371, 'גני טל', 'Ganne Tal'),
(1372, 'נצר חזני', 'Nezer Hazzani'),
(1373, 'שלווה במדבר', 'Shalva Bamidbar'),
(1374, 'כרמי קטיף', 'Karme Qatif'),
(1375, 'אבו תלול', 'Abu Tulul'),
(1376, 'באר גנים', 'Beer Gannim'),
(1377, 'שבי דרום', 'Shave Darom'),
(1378, 'שיזף', 'Shezaf'),
(1411, 'מחנה הילה', 'Mahane Hilla'),
(1412, 'מחנה תל נוף', 'Mahane Tel Nof'),
(1413, 'מחנה יהודית', 'Mahane Yehudit'),
(1414, 'מחנה מרים', 'Mahane Miryam'),
(1415, 'מחנה יפה', 'Mahane Yafa'),
(1416, 'מחנה יוכבד', 'Mahane Yokhved'),
(1418, 'מחנה טלי', 'Mahane Tali'),
(1419, 'ניצן ב''', 'Nizzan B'),
(2002, 'תנובות', 'Tenuvot'),
(2003, 'תלמי אלעזר', 'Talme El''azar'),
(2006, 'כנות', 'Kannot'),
(2008, 'שדה יצחק', 'Sede Yizhaq'),
(2009, 'יובל', 'Yuval'),
(2010, 'כפר בן נון', 'Kefar Bin Nun'),
(2011, 'ינון', 'Yinnon'),
(2012, 'אורות', 'Orot'),
(2013, 'בן שמן (מושב)', 'Ben Shemen (Moshav)'),
(2014, 'גבעולים', 'Giv''olim'),
(2015, 'שדי חמד', 'Sede Hemed'),
(2016, 'רוויה', 'Rewaya'),
(2018, 'גבעת חיים (איחוד)', NULL),
(2021, 'אשל הנשיא', 'Eshel Hanasi'),
(2023, 'להב', 'Lahav'),
(2024, 'אום אל-קוטוף', 'Umm Al-Qutuf'),
(2026, 'ירדנה', 'Yardena'),
(2029, 'מדרך עוז', 'Midrakh Oz'),
(2030, 'מנוחה', 'Menuha'),
(2033, 'בית חלקיה', 'Bet Hilqiyya'),
(2034, 'חצור הגלילית', 'Hazor Hagelilit'),
(2035, 'עדנים', 'Adanim'),
(2038, 'ברקת', 'Bareqet'),
(2039, 'קרית יערים (מוסד)', NULL),
(2042, 'עין גדי', 'En Gedi'),
(2043, 'בחן', 'Bahan'),
(2044, 'מלילות', 'Melilot'),
(2045, 'נחלה', 'Nahala'),
(2046, 'סגולה', 'Segula'),
(2047, 'ניר משה', 'Nir Moshe'),
(2048, 'ניר עקיבא', 'Nir Aqiva'),
(2049, 'שדה צבי', 'Sede Zevi'),
(2050, 'תלמי ביל"ו', 'Talme Bilu'),
(2051, 'רווחה', 'Rewaha'),
(2052, 'אביטל', 'Avital'),
(2053, 'פרזון', 'Perazon'),
(2054, 'מיטב', 'Metav'),
(2055, 'מאור', 'Ma''or'),
(2057, 'שדי תרומות', 'Sede Terumot'),
(2059, 'פעמי תש"ז', 'Pa''ame Tashaz'),
(2060, 'ברוש', 'Berosh'),
(2061, 'תדהר', 'Tidhar'),
(2062, 'תאשור', 'Te''ashur'),
(2063, 'דישון', 'Dishon'),
(2064, 'זרועה', 'Zeru''a'),
(2100, 'טירת כרמל', 'Tirat Karmel'),
(2200, 'דימונה', 'Dimona'),
(2300, 'קרית טבעון', 'Qiryat Tiv''on'),
(2400, 'אור יהודה', 'Or Yehuda'),
(2500, 'נשר', 'Nesher'),
(2530, 'באר יעקב', 'Be''er Ya''aqov'),
(2550, 'גדרה', 'Gedera'),
(2560, 'ערד', 'Arad'),
(2600, 'אילת', 'Elat'),
(2610, 'בית שמש', 'Bet Shemesh'),
(2620, 'קרית אונו', 'Qiryat Ono'),
(2630, 'קרית גת', 'Qiryat Gat'),
(2640, 'ראש העין', 'Rosh Haayin'),
(2650, 'רמת השרון', 'Ramat Hasharon'),
(2660, 'יבנה', 'Yavne'),
(2710, 'אום אל-פחם', 'Umm Al-Fahm'),
(2720, 'טירה', 'Tire'),
(2730, 'טייבה', 'Tayibe'),
(2742, 'זבארגה (שבט)', 'Zabarga'),
(2800, 'קרית שמונה', 'Qiryat Shemona'),
(3000, 'ירושלים', 'Jerusalem'),
(3400, 'חברון', NULL),
(3488, 'כפר עציון', 'Kefar Ezyon'),
(3499, 'בר כוכבא', 'Bar Kokhva'),
(3555, 'נתיב הגדוד', 'Netiv Hagedud'),
(3556, 'אלמוג', 'Almog'),
(3557, 'קדומים', 'Qedumim'),
(3558, 'תומר', 'Tomer'),
(3560, 'אלקנה', 'Elqana'),
(3561, 'מגדל עוז', 'Migdal Oz'),
(3563, 'תקוע', 'Teqoa'),
(3564, 'כוכב השחר', 'Kokhav Hashahar'),
(3565, 'רימונים', 'Rimmonim'),
(3566, 'יפית', 'Yafit'),
(3567, 'סלעית', 'Sal''it'),
(3568, 'ריחן', 'Rehan'),
(3569, 'מבוא דותן', 'Mevo Dotan'),
(3570, 'אריאל', 'Ari''el'),
(3571, 'שבי שומרון', 'Shave Shomeron'),
(3572, 'כפר תפוח', 'Kefar Tappuah'),
(3573, 'נוה צוף', 'Neve Tsuf'),
(3574, 'בית אל', 'Bet El'),
(3575, 'בית חורון', 'Bet Horon'),
(3576, 'מצפה יריחו', 'Mizpe Yeriho'),
(3578, 'שדמות מחולה', 'Shadmot Mehola'),
(3579, 'אלון מורה', 'Elon More'),
(3598, 'ארגמן', 'Argaman'),
(3599, 'מחולה', 'Mehola'),
(3601, 'קליה', 'Qalya'),
(3602, 'ראש צורים', 'Rosh Zurim'),
(3603, 'הר גילה', 'Har Gillo'),
(3604, 'אלון שבות', 'Allon Shevut'),
(3605, 'משואה', 'Massu''a'),
(3606, 'גלגל', 'Gilgal'),
(3607, 'ייט"ב', 'Yitav'),
(3608, 'מעלה אפרים', 'Ma''ale Efrayim'),
(3609, 'חמרה', 'Hamra'),
(3610, 'מצפה שלם', 'Mizpe Shalem'),
(3611, 'קרית ארבע', 'Qiryat Arba'),
(3612, 'בקעות', 'Beqa''ot'),
(3613, 'גיתית', 'Gittit'),
(3614, 'מכורה', 'Mekhora'),
(3615, 'פצאל', 'Peza''el'),
(3616, 'מעלה אדומים', 'Ma''ale Adummim'),
(3617, 'עופרה', 'Ofra'),
(3618, 'אלעזר', 'El''azar'),
(3619, 'רועי', 'Ro''i'),
(3620, 'נערן', 'Na''aran'),
(3638, 'כפר אדומים', 'Kefar Adummim'),
(3639, 'ורד יריחו', 'Wered Yeriho'),
(3640, 'קרני שומרון', 'Qarne Shomeron'),
(3641, 'שילה', 'Shilo'),
(3642, 'חומש', 'Homesh'),
(3643, 'חיננית', 'Hinnanit'),
(3644, 'גבעון החדשה', 'Giv''on Hahadasha'),
(3645, 'בית הערבה', 'Bet Haarava'),
(3646, 'חמדת', 'Nahal Hemdat'),
(3647, 'יקיר', 'Yaqir'),
(3648, 'מתתיהו', 'Mattityahu'),
(3649, 'שקד', 'Shaqed'),
(3650, 'אפרת', 'Efrat'),
(3651, 'מעלה מכמש', 'Ma''ale Mikhmas'),
(3652, 'בית אריה', 'Bet Arye'),
(3653, 'מעלה עמוס', 'Ma''ale Amos'),
(3654, 'ברקן', 'Barqan'),
(3655, 'ניל"י', 'Nili'),
(3656, 'כרמל', 'Karmel'),
(3657, 'מעון', 'Ma''on'),
(3658, 'עטרת', 'Ateret'),
(3659, 'פסגות', 'Pesagot'),
(3660, 'עמנואל', 'Immanu''el'),
(3709, 'מבוא חורון', 'Mevo Horon'),
(3710, 'ברכה', 'Berakha'),
(3711, 'שא-נור', 'Sa-Nur'),
(3712, 'ענב', 'Enav'),
(3713, 'נעמ"ה', 'Naama'),
(3715, 'עלמון', 'Almon'),
(3717, 'חרמש', 'Hermesh'),
(3719, 'תלם', 'Telem'),
(3722, 'אשכולות', 'Eshkolot'),
(3723, 'פני חבר', 'Pene Hever'),
(3724, 'נגוהות', 'Negohot'),
(3725, 'נווה דניאל', 'Newe Daniyyel'),
(3726, 'נוקדים', 'Noqedim'),
(3727, 'עלי זהב', 'Ale Zahav'),
(3729, 'כדים', 'Kaddim'),
(3730, 'גבעת זאב', 'Giv''at Ze''ev'),
(3743, 'טנא', 'Tene'),
(3744, 'ברוכין', 'Brukhin'),
(3745, 'בית יתיר', 'Bet Yattir'),
(3746, 'קרית נטפים', 'Qiryat Netafim'),
(3747, 'דולב', 'Dolev'),
(3748, 'עתניאל', 'Otni''el'),
(3749, 'יצהר', 'Yizhar'),
(3750, 'אלפי מנשה', 'Alfe Menashe'),
(3751, 'מגדלים', 'Migdalim'),
(3752, 'מעלה לבונה', 'Ma''ale Levona'),
(3754, 'אספר', 'Asefar'),
(3756, 'סוסיה', 'Suseya'),
(3757, 'ברוש הבקעה', 'Brosh Habik''a'),
(3758, 'גנים', 'Gannim'),
(3759, 'אדורה', 'Adora'),
(3760, 'אורנית', 'Oranit'),
(3762, 'איתמר', 'Itamar'),
(3763, 'גבע בנימין', 'Geva Binyamin'),
(3764, 'חגי', 'Haggai'),
(3765, 'עלי', 'Eli'),
(3766, 'כרמי צור', 'Karme Zur'),
(3767, 'נחליאל', 'Nahali''el'),
(3768, 'פדואל', 'Pedu''el'),
(3769, 'הר אדר', 'Har Adar'),
(3770, 'חשמונאים', 'Hashmona''im'),
(3777, 'סנסנה', NULL),
(3779, 'כוכב יעקב', 'Kokhav Ya''aqov'),
(3780, 'ביתר עילית', 'Betar Illit'),
(3781, 'קדר', 'Qedar'),
(3782, 'רותם', 'Rotem'),
(3783, 'גבעות', 'Gva''ot'),
(3784, 'שמעה', 'Shim''a'),
(3785, 'משכיות', 'Maskiyyot'),
(3786, 'אובנת', 'Ovnat'),
(3787, 'נעלה', 'Na''ale'),
(3788, 'טלמון', 'Talmon'),
(3790, 'נופים', 'Nofim'),
(3791, 'צופים', 'Zufin'),
(3793, 'אבני חפץ', 'Avne Hefez'),
(3794, 'בת עין', 'Bat Ayin'),
(3795, 'רבבה', 'Revava'),
(3796, 'כפר האורנים', 'Kefar Haoranim'),
(3797, 'מודיעין עילית', 'Modi''in Illit'),
(3815, 'תל ציון', 'Tel Tsiyon'),
(3822, 'רחלים', 'Rehelim'),
(3823, 'גני מודיעין', 'Ganne Modiin'),
(3824, 'עמיחי', 'Ammihay'),
(3825, 'מבואות יריחו', 'Mevo''ot Yeriho'),
(3826, 'שער שומרון', 'Sha''ar Shomron'),
(3861, 'עשהאל', 'Asa''el'),
(3862, 'גבעות הרואה', 'Giv''ot Haro''e'),
(3863, 'מלאכי השלום', 'Mal''akhe Hashlom'),
(3864, 'בית חוגלה', 'Bet Hogla'),
(3865, 'משמר יהודה', 'Mishmar Yehuda'),
(3868, 'שחרית', 'Shaharit'),
(3869, 'אביגיל', 'Avigayil'),
(3870, 'חרשה', 'Haresha'),
(3871, 'מגרון', 'Migron'),
(3872, 'שבות רחל', 'Shvut Rahel'),
(3873, 'טל מנשה', 'Tal Menashe'),
(3874, 'עדי עד', 'Ade Ad'),
(3875, 'אחיה', 'Ahiya'),
(3876, 'נופי פרת', 'Nofe Prat'),
(3877, 'נווה גדיד', 'Neve Gadid'),
(3878, 'תמרה', 'Tmara'),
(3879, 'מעוז', 'Ma''oz'),
(3880, 'עיבל', 'Eval'),
(3887, 'נזר שומרון', 'Nezer Shomron'),
(3889, 'כרם רעים', 'Kerem Re''im'),
(3890, 'נריה', 'Neriya'),
(3891, 'איבי הנחל', 'Ibbe Hanahal'),
(3892, 'לשם', 'Leshem'),
(3893, 'גודר', 'Goder'),
(3894, 'פרשים', 'Parashim'),
(3895, 'קדם ערבה', 'Kedem Arava'),
(3896, 'יונדב', 'Yonadav'),
(3897, 'בתרון', 'Bitron'),
(3898, 'אלון', 'Allon'),
(3899, 'מצפה זיף', 'Mitspe Zif'),
(3901, 'לח"י', 'Lehi'),
(3902, 'כנפי שחר', 'Kanfe Shahar'),
(3903, 'מצוקי ארץ', 'Metsuke Erets'),
(3904, 'עין ייט"ב', 'En Yitav'),
(3905, 'אביה', 'Aviya'),
(3906, 'אסיף', 'Asif'),
(3907, 'הר בזק', 'Har Bezek'),
(3908, 'סחלב', 'Sahlav'),
(3909, 'כרמי עוז', 'Karme Oz'),
(3910, 'שירה', 'Shira'),
(3922, 'פני קדם', 'Pne Kedem'),
(3923, 'קרן יער', 'Keren Ya''ar'),
(3987, 'אדוריים', 'Adorayim'),
(4000, 'חיפה', 'Haifa'),
(4001, 'בוקעאתא', 'Buq''ata'),
(4002, 'אלי-עד', 'Eli-Ad'),
(4003, 'אל-רום', 'El-Rom'),
(4004, 'כפר חרוב', 'Kefar Haruv'),
(4005, 'חספין', 'Haspin'),
(4006, 'קשת', 'Qeshet'),
(4007, 'יונתן', 'Yonatan'),
(4008, 'מעלה גמלא', 'Ma''ale Gamla'),
(4009, 'שעל', 'Sha''al'),
(4010, 'אודם', 'Odem'),
(4011, 'אבני איתן', 'Avne Etan'),
(4012, 'אניעם', 'Ani''am'),
(4013, 'אורטל', 'Ortal'),
(4014, 'נטור', 'Natur'),
(4015, 'בני יהודה', 'Bene Yehuda'),
(4017, 'אלוני הבשן', 'Allone Habashan'),
(4019, 'מיצר', 'Mezar'),
(4021, 'גבעת יואב', 'Giv''at Yo''av'),
(4022, 'גשור', 'Geshur'),
(4024, 'קלע', 'Qela'),
(4025, 'קדמת צבי', 'Qidmat Zevi'),
(4026, 'חד-נס', 'Had-Nes'),
(4028, 'כנף', 'Kanaf'),
(4029, 'רמת הנשיא טראמפ', 'President Trump Hei'),
(4035, 'נמרוד', 'Nimrod'),
(4100, 'קצרין', 'Qazrin'),
(4101, 'מרום גולן', 'Merom Golan'),
(4201, 'מג''דל שמס', 'Majdal Shams'),
(4203, 'מסעדה', 'Mas''ade'),
(4204, 'מבוא חמה', 'Mevo Hamma'),
(4301, 'אפיק', 'Afiq'),
(4303, 'נווה אטי"ב', 'Newe Ativ'),
(4304, 'נוב', 'Nov'),
(4501, 'ע''ג''ר', 'Ghajar'),
(4502, 'עין קנייא', 'Ein Qiniyye'),
(4503, 'עין זיוון', 'En Ziwan'),
(4551, 'נאות גולן', 'Ne''ot Golan'),
(4701, 'רמת מגשימים', 'Ramat Magshimim'),
(4702, 'רמות', 'Ramot'),
(5000, 'תל אביב - יפו', 'Tel Aviv - Yafo'),
(6000, 'באקה אל-גרביה', 'Baqa Al-Gharbiyye'),
(6100, 'בני ברק', 'Bene Beraq'),
(6200, 'בת ים', 'Bat Yam'),
(6300, 'גבעתיים', 'Giv''atayim'),
(6400, 'הרצליה', 'Herzeliyya'),
(6500, 'חדרה', 'Hadera'),
(6600, 'חולון', 'Holon'),
(6700, 'טבריה', 'Tiberias'),
(6800, 'קרית אתא', 'Qiryat Atta'),
(6900, 'כפר סבא', 'Kefar Sava'),
(7000, 'לוד', 'Lod'),
(7100, 'אשקלון', 'Ashqelon'),
(7200, 'נס ציונה', 'Nes Ziyyona'),
(7300, 'נצרת', 'Nazareth'),
(7400, 'נתניה', 'Netanya'),
(7500, 'סח''נין', 'Sakhnin'),
(7600, 'עכו', 'Akko'),
(7700, 'עפולה', 'Afula'),
(7800, 'פרדס חנה-כרכור', 'Pardes Hanna-Karkur'),
(7900, 'פתח תקווה', 'Petah Tiqwa'),
(8000, 'צפת', 'Zefat'),
(8200, 'קרית מוצקין', 'Qiryat Motzkin'),
(8300, 'ראשון לציון', 'Rishon Leziyyon'),
(8400, 'רחובות', 'Rehovot'),
(8500, 'רמלה', 'Ramla'),
(8600, 'רמת גן', 'Ramat Gan'),
(8700, 'רעננה', 'Ra''anana'),
(8800, 'שפרעם', 'Shefar''am'),
(8900, 'טמרה', 'Tamra'),
(9000, 'באר שבע', 'Be''er Sheva'),
(9100, 'נהריה', 'Nahariyya'),
(9200, 'בית שאן', 'Bet She''an'),
(9300, 'זכרון יעקב', 'Zikhron Ya''aqov'),
(9400, 'יהוד-מונוסון', 'Yehud-Monoson'),
(9500, 'קרית ביאליק', 'Qiryat Bialik'),
(9600, 'קרית ים', 'Qiryat Yam'),
(9700, 'הוד השרון', 'Hod Hasharon'),
(9800, 'בנימינה-גבעת עדה', 'Binyamina');

-- 2. The four columns on staff_members ----------------------------------------------------------------------------------
-- The house number pattern is the one of the TypeScript and Kotlin rules: digits, Latin letters, the Hebrew letters alef to
-- tav (final forms included) and "/", one to ten of them. The ranges are by code point, so no collation lets an accented
-- letter, an Arabic digit or a Hebrew point through.
ALTER TABLE app.staff_members
  ADD COLUMN home_country      text,
  ADD COLUMN home_city_code    integer,
  ADD COLUMN home_street       text,
  ADD COLUMN home_house_number text,
  ADD CONSTRAINT staff_members_home_country_check
    CHECK (home_country IS NULL OR home_country = 'IL'),
  ADD CONSTRAINT staff_members_home_country_city_check
    CHECK ((home_country IS NULL) = (home_city_code IS NULL)),
  ADD CONSTRAINT staff_members_home_street_check
    CHECK (home_street IS NULL OR (home_street = btrim(home_street) AND char_length(home_street) BETWEEN 2 AND 200)),
  ADD CONSTRAINT staff_members_home_house_number_check
    CHECK (home_house_number IS NULL OR home_house_number ~ '^[0-9A-Za-zא-ת/]{1,10}$'),
  ADD CONSTRAINT staff_members_home_house_number_tree_check
    CHECK (home_house_number IS NULL OR (home_street IS NOT NULL AND home_city_code IS NOT NULL)),
  ADD CONSTRAINT staff_members_home_city_code_fkey
    FOREIGN KEY (home_city_code) REFERENCES app.localities (code);

-- 3. Copy the old text into home_street ---------------------------------------------------------------------------------
-- The old CHECK (trimmed, 2 to 200 characters) is the new street CHECK, so every copied value passes. The touch-version
-- trigger is off for the statement (as in 20261120000200), so no row's version or updated_at moves at deploy.
ALTER TABLE app.staff_members DISABLE TRIGGER staff_members_touch_version;
UPDATE app.staff_members SET home_street = home_address WHERE home_address IS NOT NULL;
ALTER TABLE app.staff_members ENABLE TRIGGER staff_members_touch_version;

-- 4. The guard trigger goes, the guard function is replaced, the old column goes ----------------------------------------
-- The trigger's column list names home_address, so the column cannot be dropped while it exists (and CASCADE would drop the
-- email guard with it). customers_contact_guard keeps using the same function.
DROP TRIGGER staff_members_contact_guard ON app.staff_members;

-- The tree rule for a whole address. IMMUTABLE and invoker-run: the guard trigger calls it as the acting role.
CREATE FUNCTION app.home_address_tree_ok(p_city_code integer, p_street text, p_house_number text) RETURNS boolean
LANGUAGE sql IMMUTABLE
SET search_path = ''
AS $$
  SELECT (p_street IS NULL OR p_city_code IS NOT NULL)
     AND (p_house_number IS NULL OR (p_street IS NOT NULL AND p_city_code IS NOT NULL))
$$;
REVOKE ALL ON FUNCTION app.home_address_tree_ok(integer, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.home_address_tree_ok(integer, text, text) TO app_api;

-- As in 20261120000200 (D467, ruling 15): an app_api write that changes customers.email, staff_members.email or an address
-- column is FORBIDDEN, a manager with staff.admin included; the person's own definer functions run as the owner and pass.
-- New: for any role, a staff write that changes the address and leaves its tree broken is DETAILS_INCOMPLETE, so a street
-- never lands without a city. The tree check sits outside the app_api branch, because the definer functions that write the
-- address run as the owner. A write that leaves the address as it is skips the check, so a legacy row can still change its
-- email or names. An INSERT is not guarded, as before.
CREATE OR REPLACE FUNCTION app.guard_person_contact() RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF current_user = 'app_api' THEN
    IF NEW.email IS DISTINCT FROM OLD.email THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'FORBIDDEN';
    END IF;
    IF TG_TABLE_NAME = 'staff_members' THEN
      IF (NEW.home_country, NEW.home_city_code, NEW.home_street, NEW.home_house_number)
         IS DISTINCT FROM (OLD.home_country, OLD.home_city_code, OLD.home_street, OLD.home_house_number) THEN
        RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'FORBIDDEN';
      END IF;
    END IF;
  END IF;
  IF TG_TABLE_NAME = 'staff_members' THEN
    IF (NEW.home_country, NEW.home_city_code, NEW.home_street, NEW.home_house_number)
       IS DISTINCT FROM (OLD.home_country, OLD.home_city_code, OLD.home_street, OLD.home_house_number)
       AND NOT app.home_address_tree_ok(NEW.home_city_code, NEW.home_street, NEW.home_house_number) THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'DETAILS_INCOMPLETE';
    END IF;
  END IF;
  RETURN NEW;
END
$$;

ALTER TABLE app.staff_members DROP COLUMN home_address;

-- app_api has table-level UPDATE on staff_members (20261019000900), so the trigger names all four columns.
CREATE TRIGGER staff_members_contact_guard
  BEFORE UPDATE OF email, home_country, home_city_code, home_street, home_house_number ON app.staff_members
  FOR EACH ROW EXECUTE FUNCTION app.guard_person_contact();

-- 5. The address as one object -----------------------------------------------------------------------------------------
-- Null when all four columns are null; otherwise the country, the city's code and both names (the English one may be null),
-- the street and the house number. A legacy row gives its street with every other key null. Runs with the caller's rights:
-- app_api reads app.localities.
CREATE FUNCTION app.home_address_json(p_country text, p_city_code integer, p_street text, p_house_number text) RETURNS jsonb
LANGUAGE sql STABLE
SET search_path = ''
AS $$
  SELECT CASE
           WHEN p_country IS NULL AND p_city_code IS NULL AND p_street IS NULL AND p_house_number IS NULL THEN NULL::jsonb
           ELSE pg_catalog.jsonb_build_object(
                  'country', p_country,
                  'city_code', p_city_code,
                  'city_he', (SELECT l.name_he FROM app.localities l WHERE l.code = p_city_code),
                  'city_en', (SELECT l.name_en FROM app.localities l WHERE l.code = p_city_code),
                  'street', p_street,
                  'house_number', p_house_number)
         END
$$;
REVOKE ALL ON FUNCTION app.home_address_json(text, integer, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.home_address_json(text, integer, text, text) TO app_api;

-- 6. The writers --------------------------------------------------------------------------------------------------------
-- app.set_my_details as in 20261122000400 (D500 review, D464), with the address as the city's code, the street and the house
-- number in place of one text. An unknown city is DETAILS_INVALID (never the foreign key's 23503, which the API would turn
-- into a 500), checked before the account lock. After the lock, a broken tree is DETAILS_INCOMPLETE when some active staff
-- row of the account holds a different address; an address equal to what the rows hold passes, so a reopened form with a
-- legacy street saves as it is (the trigger skips the same case). The country is 'IL' exactly when a city is given.
DROP FUNCTION app.set_my_details(text, text, text, date, text, text);
CREATE FUNCTION app.set_my_details(p_name_he text, p_name_en text, p_gender text, p_birth_date date, p_email text,
                                   p_home_city_code integer, p_home_street text, p_home_house_number text)
RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_account   uuid := app.ctx_account();
  v_today     date := (pg_catalog.now() AT TIME ZONE 'Asia/Jerusalem')::date;
  v_country   text := CASE WHEN p_home_city_code IS NULL THEN NULL ELSE 'IL' END;
  v_confirmed boolean;
  v_version   bigint;
BEGIN
  IF v_account IS NULL OR NOT app.actor_session_ok() THEN
    RAISE EXCEPTION 'UNAUTHENTICATED';
  END IF;
  IF p_birth_date IS NOT NULL AND p_birth_date > v_today THEN
    RAISE EXCEPTION 'DETAILS_INVALID';
  END IF;
  IF p_home_city_code IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM app.localities l WHERE l.code = p_home_city_code) THEN
    RAISE EXCEPTION 'DETAILS_INVALID';
  END IF;

  -- The account row first (lock order), then the person rows.
  SELECT a.details_confirmed_at IS NOT NULL INTO v_confirmed FROM app.app_accounts a WHERE a.id = v_account FOR UPDATE;
  IF NOT EXISTS (SELECT 1 FROM app.staff_members sm WHERE sm.account_id = v_account AND sm.state = 'active')
     AND NOT EXISTS (SELECT 1
                       FROM app.member_auth_bindings b
                       JOIN app.member_records m
                         ON m.organization_id = b.organization_id AND m.branch_id = b.branch_id AND m.id = b.member_id
                      WHERE b.account_id = v_account AND b.revoked_at IS NULL AND m.hidden_at IS NULL) THEN
    RAISE EXCEPTION 'NOT_FOUND';
  END IF;

  IF NOT app.home_address_tree_ok(p_home_city_code, p_home_street, p_home_house_number)
     AND EXISTS (SELECT 1
                   FROM app.staff_members sm
                  WHERE sm.account_id = v_account AND sm.state = 'active'
                    AND (sm.home_city_code, sm.home_street, sm.home_house_number)
                        IS DISTINCT FROM (p_home_city_code, p_home_street, p_home_house_number)) THEN
    RAISE EXCEPTION 'DETAILS_INCOMPLETE';
  END IF;

  IF v_confirmed THEN
    UPDATE app.customers c
       SET name_he = COALESCE(c.name_he, p_name_he), name_en = COALESCE(c.name_en, p_name_en),
           birth_date = COALESCE(c.birth_date, p_birth_date), email = p_email
      FROM (SELECT DISTINCT m.organization_id, m.customer_id
              FROM app.member_auth_bindings b
              JOIN app.member_records m
                ON m.organization_id = b.organization_id AND m.branch_id = b.branch_id AND m.id = b.member_id
             WHERE b.account_id = v_account AND b.revoked_at IS NULL AND m.hidden_at IS NULL) t
     WHERE c.organization_id = t.organization_id AND c.id = t.customer_id;

    UPDATE app.customers c
       SET gender = p_gender
      FROM (SELECT DISTINCT m.organization_id, m.customer_id
              FROM app.member_auth_bindings b
              JOIN app.member_records m
                ON m.organization_id = b.organization_id AND m.branch_id = b.branch_id AND m.id = b.member_id
             WHERE b.account_id = v_account AND b.revoked_at IS NULL AND m.hidden_at IS NULL) t
     WHERE c.organization_id = t.organization_id AND c.id = t.customer_id
       AND c.gender IS NULL AND p_gender IS NOT NULL;

    UPDATE app.staff_members sm
       SET name_he = COALESCE(sm.name_he, p_name_he), name_en = COALESCE(sm.name_en, p_name_en),
           birth_date = COALESCE(sm.birth_date, p_birth_date), email = p_email,
           home_country = v_country, home_city_code = p_home_city_code, home_street = p_home_street,
           home_house_number = p_home_house_number
     WHERE sm.account_id = v_account AND sm.state = 'active';

    UPDATE app.staff_members sm
       SET gender = p_gender
     WHERE sm.account_id = v_account AND sm.state = 'active' AND sm.gender IS NULL AND p_gender IS NOT NULL;
  ELSE
    UPDATE app.customers c
       SET name_he = p_name_he, name_en = p_name_en, gender = p_gender, birth_date = p_birth_date, email = p_email
      FROM (SELECT DISTINCT m.organization_id, m.customer_id
              FROM app.member_auth_bindings b
              JOIN app.member_records m
                ON m.organization_id = b.organization_id AND m.branch_id = b.branch_id AND m.id = b.member_id
             WHERE b.account_id = v_account AND b.revoked_at IS NULL AND m.hidden_at IS NULL) t
     WHERE c.organization_id = t.organization_id AND c.id = t.customer_id;

    UPDATE app.staff_members sm
       SET name_he = p_name_he, name_en = p_name_en, gender = p_gender, birth_date = p_birth_date, email = p_email,
           home_country = v_country, home_city_code = p_home_city_code, home_street = p_home_street,
           home_house_number = p_home_house_number
     WHERE sm.account_id = v_account AND sm.state = 'active';
  END IF;

  UPDATE app.app_accounts a
     SET details_confirmed_at = pg_catalog.now()
   WHERE a.id = v_account
  RETURNING a.version INTO v_version;
  RETURN v_version;
END
$$;
REVOKE ALL ON FUNCTION app.set_my_details(text, text, text, date, text, integer, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.set_my_details(text, text, text, date, text, integer, text, text) TO app_api;

-- app.me_details as in 20261122000400: a staff row's address is now the object of app.home_address_json (or null), a member's
-- is null.
CREATE OR REPLACE FUNCTION app.me_details() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_account   uuid := app.ctx_account();
  v_session   uuid := app.ctx_session();
  v_confirmed boolean;
  v_result    jsonb;
BEGIN
  IF v_account IS NULL OR v_session IS NULL THEN
    RAISE EXCEPTION 'UNAUTHENTICATED';
  END IF;
  PERFORM 1
    FROM app.session_access s
    JOIN app.app_accounts a ON a.id = s.account_id
   WHERE s.id = v_session
     AND s.account_id = v_account
     AND s.state = 'valid'
     AND s.expires_at > pg_catalog.now()
     AND s.security_epoch = a.security_epoch;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'UNAUTHENTICATED';
  END IF;

  SELECT a.details_confirmed_at IS NOT NULL INTO v_confirmed FROM app.app_accounts a WHERE a.id = v_account;

  SELECT pg_catalog.jsonb_build_object(
           'kind', 'staff', 'name_he', sm.name_he, 'name_en', sm.name_en, 'gender', sm.gender,
           'birth_date', sm.birth_date, 'email', sm.email,
           'home_address', app.home_address_json(sm.home_country, sm.home_city_code, sm.home_street, sm.home_house_number),
           'confirmed', v_confirmed)
    INTO v_result
    FROM app.staff_members sm
   WHERE sm.account_id = v_account AND sm.state = 'active'
   ORDER BY sm.id
   LIMIT 1;
  IF v_result IS NOT NULL THEN
    RETURN v_result;
  END IF;

  SELECT pg_catalog.jsonb_build_object(
           'kind', 'member', 'name_he', c.name_he, 'name_en', c.name_en, 'gender', c.gender,
           'birth_date', c.birth_date, 'email', c.email, 'home_address', NULL::jsonb,
           'confirmed', v_confirmed)
    INTO v_result
    FROM app.member_auth_bindings b
    JOIN app.member_records m
      ON m.organization_id = b.organization_id AND m.branch_id = b.branch_id AND m.id = b.member_id
    JOIN app.customers c ON c.organization_id = m.organization_id AND c.id = m.customer_id
   WHERE b.account_id = v_account AND b.revoked_at IS NULL AND m.hidden_at IS NULL
   ORDER BY b.bound_at, b.id
   LIMIT 1;
  RETURN v_result;
END
$$;

-- app.set_my_contact as in 20261122000400, with the address as the three fields. The same checks as app.set_my_details when
-- p_set_address is true: an unknown city is DETAILS_INVALID before the lock, a broken tree DETAILS_INCOMPLETE after it
-- when some active staff row holds a different address. An address of nulls clears it.
DROP FUNCTION app.set_my_contact(text, text, boolean, boolean);
CREATE FUNCTION app.set_my_contact(p_email text, p_home_city_code integer, p_home_street text, p_home_house_number text,
                                   p_set_email boolean, p_set_address boolean)
RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_account uuid := app.ctx_account();
  v_country text := CASE WHEN p_home_city_code IS NULL THEN NULL ELSE 'IL' END;
  v_version bigint;
BEGIN
  IF v_account IS NULL OR NOT app.actor_session_ok() THEN
    RAISE EXCEPTION 'UNAUTHENTICATED';
  END IF;
  IF COALESCE(p_set_address, false) AND p_home_city_code IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM app.localities l WHERE l.code = p_home_city_code) THEN
    RAISE EXCEPTION 'DETAILS_INVALID';
  END IF;

  PERFORM 1 FROM app.app_accounts a WHERE a.id = v_account FOR UPDATE;
  IF NOT EXISTS (SELECT 1 FROM app.staff_members sm WHERE sm.account_id = v_account AND sm.state = 'active')
     AND NOT EXISTS (SELECT 1
                       FROM app.member_auth_bindings b
                       JOIN app.member_records m
                         ON m.organization_id = b.organization_id AND m.branch_id = b.branch_id AND m.id = b.member_id
                      WHERE b.account_id = v_account AND b.revoked_at IS NULL AND m.hidden_at IS NULL) THEN
    RAISE EXCEPTION 'NOT_FOUND';
  END IF;

  IF COALESCE(p_set_address, false)
     AND NOT app.home_address_tree_ok(p_home_city_code, p_home_street, p_home_house_number)
     AND EXISTS (SELECT 1
                   FROM app.staff_members sm
                  WHERE sm.account_id = v_account AND sm.state = 'active'
                    AND (sm.home_city_code, sm.home_street, sm.home_house_number)
                        IS DISTINCT FROM (p_home_city_code, p_home_street, p_home_house_number)) THEN
    RAISE EXCEPTION 'DETAILS_INCOMPLETE';
  END IF;

  IF COALESCE(p_set_email, false) THEN
    UPDATE app.customers c
       SET email = p_email
      FROM (SELECT DISTINCT m.organization_id, m.customer_id
              FROM app.member_auth_bindings b
              JOIN app.member_records m
                ON m.organization_id = b.organization_id AND m.branch_id = b.branch_id AND m.id = b.member_id
             WHERE b.account_id = v_account AND b.revoked_at IS NULL AND m.hidden_at IS NULL) t
     WHERE c.organization_id = t.organization_id AND c.id = t.customer_id;
    UPDATE app.staff_members sm SET email = p_email WHERE sm.account_id = v_account AND sm.state = 'active';
  END IF;
  IF COALESCE(p_set_address, false) THEN
    UPDATE app.staff_members sm
       SET home_country = v_country, home_city_code = p_home_city_code, home_street = p_home_street,
           home_house_number = p_home_house_number
     WHERE sm.account_id = v_account AND sm.state = 'active';
  END IF;

  UPDATE app.app_accounts a
     SET updated_at = pg_catalog.now()
   WHERE a.id = v_account
  RETURNING a.version INTO v_version;
  RETURN v_version;
END
$$;
REVOKE ALL ON FUNCTION app.set_my_contact(text, integer, text, text, boolean, boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.set_my_contact(text, integer, text, text, boolean, boolean) TO app_api;
