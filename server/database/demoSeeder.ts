import fs from 'fs';
import path from 'path';
import bcrypt from 'bcryptjs';
import { config } from '../config.ts';
import { db, getSetting, setSetting } from './db.ts';
import type { CombinedAssessmentLabel } from '../services/aiDetectionService.ts';

type DemoClaimStatus =
  | 'Submitted'
  | 'AI Verification Pending'
  | 'Manual Review Required'
  | 'Additional Evidence Requested'
  | 'Accepted'
  | 'Rejected'
  | 'Refund Processing'
  | 'Refund Completed';

type DemoCategory = 'Clothing' | 'Electronics' | 'Footwear' | 'Bags' | 'Accessories';
type DemoViewType = 'front' | 'back' | 'side' | 'damaged';

interface DemoCustomerSeed {
  full_name: string;
  email: string;
  phone: string;
  address: string;
  monthsAgo: number;
  dayOffset: number;
}

interface DemoProductTemplate {
  category: DemoCategory;
  name: string;
  description: string;
  amount: number;
  returnReason: string;
  damageDescription: string;
  palette: [string, string];
}

const DEMO_CUSTOMERS: DemoCustomerSeed[] = [
  {
    full_name: config.demoCustomer.name,
    email: config.demoCustomer.email.toLowerCase(),
    phone: '+91 98201 44510',
    address: '100 Feet Road, Indiranagar, Bengaluru, Karnataka',
    monthsAgo: 5,
    dayOffset: 2,
  },
  {
    full_name: 'Priya Nair',
    email: 'priya.nair@trustlens-demo.in',
    phone: '+91 98470 23104',
    address: 'Panampilly Nagar, Kochi, Kerala',
    monthsAgo: 5,
    dayOffset: 6,
  },
  {
    full_name: 'Rohan Kulkarni',
    email: 'rohan.kulkarni@trustlens-demo.in',
    phone: '+91 97654 11820',
    address: 'Paud Road, Kothrud, Pune, Maharashtra',
    monthsAgo: 5,
    dayOffset: 11,
  },
  {
    full_name: 'Ananya Iyer',
    email: 'ananya.iyer@trustlens-demo.in',
    phone: '+91 98401 67239',
    address: 'Lattice Bridge Road, Adyar, Chennai, Tamil Nadu',
    monthsAgo: 4,
    dayOffset: 3,
  },
  {
    full_name: 'Vikramaditya Singh',
    email: 'vikram.singh@trustlens-demo.in',
    phone: '+91 98290 55412',
    address: 'Malviya Nagar, Jaipur, Rajasthan',
    monthsAgo: 4,
    dayOffset: 9,
  },
  {
    full_name: 'Sneha Reddy',
    email: 'sneha.reddy@trustlens-demo.in',
    phone: '+91 99490 88211',
    address: 'Road No. 36, Jubilee Hills, Hyderabad, Telangana',
    monthsAgo: 4,
    dayOffset: 15,
  },
  {
    full_name: 'Arjun Mehta',
    email: 'arjun.mehta@trustlens-demo.in',
    phone: '+91 98250 31904',
    address: 'CG Road, Navrangpura, Ahmedabad, Gujarat',
    monthsAgo: 3,
    dayOffset: 4,
  },
  {
    full_name: 'Kavya Deshmukh',
    email: 'kavya.deshmukh@trustlens-demo.in',
    phone: '+91 98204 77615',
    address: 'Pali Hill, Bandra West, Mumbai, Maharashtra',
    monthsAgo: 3,
    dayOffset: 10,
  },
  {
    full_name: 'Siddharth Verma',
    email: 'siddharth.verma@trustlens-demo.in',
    phone: '+91 94150 61290',
    address: 'Vibhuti Khand, Gomti Nagar, Lucknow, Uttar Pradesh',
    monthsAgo: 3,
    dayOffset: 18,
  },
  {
    full_name: 'Meera Krishnan',
    email: 'meera.krishnan@trustlens-demo.in',
    phone: '+91 98408 40921',
    address: 'Luz Church Road, Mylapore, Chennai, Tamil Nadu',
    monthsAgo: 2,
    dayOffset: 2,
  },
  {
    full_name: 'Aditya Chatterjee',
    email: 'aditya.chatterjee@trustlens-demo.in',
    phone: '+91 98300 71452',
    address: 'Sector V, Salt Lake City, Kolkata, West Bengal',
    monthsAgo: 2,
    dayOffset: 8,
  },
  {
    full_name: 'Divya Joshi',
    email: 'divya.joshi@trustlens-demo.in',
    phone: '+91 98220 90344',
    address: 'FC Road, Shivaji Nagar, Pune, Maharashtra',
    monthsAgo: 2,
    dayOffset: 14,
  },
  {
    full_name: 'Karan Malhotra',
    email: 'karan.malhotra@trustlens-demo.in',
    phone: '+91 98110 28477',
    address: 'Block E, Hauz Khas, New Delhi',
    monthsAgo: 1,
    dayOffset: 1,
  },
  {
    full_name: 'Neha Patel',
    email: 'neha.patel@trustlens-demo.in',
    phone: '+91 98251 64098',
    address: 'VIP Road, Vesu, Surat, Gujarat',
    monthsAgo: 1,
    dayOffset: 7,
  },
  {
    full_name: 'Rahul Bansal',
    email: 'rahul.bansal@trustlens-demo.in',
    phone: '+91 98140 53219',
    address: 'Sector 17, Chandigarh',
    monthsAgo: 1,
    dayOffset: 12,
  },
  {
    full_name: 'Pooja Hegde',
    email: 'pooja.hegde@trustlens-demo.in',
    phone: '+91 99001 44187',
    address: 'Sampige Road, Malleshwaram, Bengaluru, Karnataka',
    monthsAgo: 1,
    dayOffset: 17,
  },
  {
    full_name: 'Nikhil Agarwal',
    email: 'nikhil.agarwal@trustlens-demo.in',
    phone: '+91 98230 81722',
    address: 'Civil Lines, Nagpur, Maharashtra',
    monthsAgo: 0,
    dayOffset: 1,
  },
  {
    full_name: 'Shreya Banerjee',
    email: 'shreya.banerjee@trustlens-demo.in',
    phone: '+91 98311 62940',
    address: 'Ballygunge Circular Road, Kolkata, West Bengal',
    monthsAgo: 0,
    dayOffset: 3,
  },
  {
    full_name: 'Varun Menon',
    email: 'varun.menon@trustlens-demo.in',
    phone: '+91 98472 19384',
    address: 'Edappally Toll, Kochi, Kerala',
    monthsAgo: 0,
    dayOffset: 5,
  },
  {
    full_name: 'Ishita Kapoor',
    email: 'ishita.kapoor@trustlens-demo.in',
    phone: '+91 98105 90122',
    address: 'Sector C, Vasant Kunj, New Delhi',
    monthsAgo: 0,
    dayOffset: 7,
  },
];

const PRODUCT_CATALOG: DemoProductTemplate[] = [
  // Clothing (10)
  {
    category: 'Clothing',
    name: 'Tailored Linen Two-Button Blazer',
    description: 'Sandstone beige European flax blazer, Size 40R, breathable viscose half-lining.',
    amount: 145.0,
    returnReason: 'Arrived Physically Damaged',
    damageDescription: 'Noticeable fabric tear along the left lapel seam and missing spare cuff button.',
    palette: ['#8B5CF6', '#22D3EE'],
  },
  {
    category: 'Clothing',
    name: 'Merino Wool Knit Cardigan',
    description: 'Charcoal extra-fine merino wool cardigan with horn buttons, Size M.',
    amount: 112.5,
    returnReason: 'Cosmetic Defect / Scratches',
    damageDescription: 'Pulled yarn threads near the front pocket and uneven knit tension on sleeve.',
    palette: ['#6366F1', '#38BDF8'],
  },
  {
    category: 'Clothing',
    name: 'Japanese Selvedge Denim Jacket',
    description: '14oz raw indigo selvedge trucker jacket with copper rivets, Size L.',
    amount: 168.0,
    returnReason: 'Incorrect Item Delivered',
    damageDescription: 'Received washed light-blue relaxed fit instead of raw indigo selvedge.',
    palette: ['#3B82F6', '#8B5CF6'],
  },
  {
    category: 'Clothing',
    name: 'Handloom Silk Kurta Tunic Set',
    description: 'Deep emerald handwoven silk blend kurta with matching churidar, Size M.',
    amount: 129.0,
    returnReason: 'Arrived Physically Damaged',
    damageDescription: 'Dye transfer stain across the lower hem and loose collar embroidery.',
    palette: ['#10B981', '#22D3EE'],
  },
  {
    category: 'Clothing',
    name: 'Stormproof Belted Trench Coat',
    description: 'Double-breasted water-repellent gabardine trench in midnight navy, Size S.',
    amount: 215.0,
    returnReason: 'Defective / Not Functioning',
    damageDescription: 'Main storm-flap snap fasteners fail to latch and belt buckle prong is bent.',
    palette: ['#8B5CF6', '#10B981'],
  },
  {
    category: 'Clothing',
    name: 'Cashmere Crewneck Pullover',
    description: 'Heather slate 2-ply Mongolian cashmere sweater, Size M.',
    amount: 184.0,
    returnReason: 'Arrived Physically Damaged',
    damageDescription: 'Small puncture hole near the right shoulder rib seam discovered upon unboxing.',
    palette: ['#06B6D4', '#A855F7'],
  },
  {
    category: 'Clothing',
    name: 'Pleated Satin Midi Wrap Dress',
    description: 'Burgundy satin pleated wrap dress with concealed side zip, Size S.',
    amount: 96.0,
    returnReason: 'Defective / Not Functioning',
    damageDescription: 'Concealed side zipper snags halfway and stitching separated at waist.',
    palette: ['#EC4899', '#8B5CF6'],
  },
  {
    category: 'Clothing',
    name: 'Heavyweight Organic Cotton Hoodie',
    description: '480gsm loopback fleece pullover hoodie in slate black, Size XL.',
    amount: 78.0,
    returnReason: 'Cosmetic Defect / Scratches',
    damageDescription: 'Faded bleach-like spot on chest panel and frayed drawstring eyelet.',
    palette: ['#64748B', '#22D3EE'],
  },
  {
    category: 'Clothing',
    name: 'Stretch Twill Chino Trousers',
    description: 'Olive slim-tapered organic cotton chinos, Waist 32 / Length 32.',
    amount: 64.5,
    returnReason: 'Missing Components or Accessories',
    damageDescription: 'Waistband button missing entirely from factory packaging.',
    palette: ['#10B981', '#8B5CF6'],
  },
  {
    category: 'Clothing',
    name: 'Embroidered Festive Nehru Jacket',
    description: 'Ivory jacquard sleeveless waistcoat with antique brass buttons, Size 40.',
    amount: 138.0,
    returnReason: 'Arrived Physically Damaged',
    damageDescription: 'Broken top brass button and loose sequin thread on chest placket.',
    palette: ['#F59E0B', '#8B5CF6'],
  },

  // Electronics (10)
  {
    category: 'Electronics',
    name: 'Sony WH-1000XM5 ANC Headphones',
    description: 'Midnight black over-ear wireless noise-canceling headphones with hard carry case.',
    amount: 348.0,
    returnReason: 'Defective / Not Functioning',
    damageDescription: 'Right earcup emits static whine when ANC mode is enabled and hinge creaks.',
    palette: ['#22D3EE', '#8B5CF6'],
  },
  {
    category: 'Electronics',
    name: 'Tactile Mechanical Gaming Keyboard',
    description: '75% aluminum gasket-mount wireless keyboard with hot-swappable tactile switches.',
    amount: 159.0,
    returnReason: 'Defective / Not Functioning',
    damageDescription: 'Row of function keys F1–F4 fails to register keystrokes in wired and 2.4GHz modes.',
    palette: ['#8B5CF6', '#EC4899'],
  },
  {
    category: 'Electronics',
    name: '50mm f/1.4 Mirrorless Prime Lens',
    description: 'Full-frame autofocus prime lens with weather-sealed metal mount and hood.',
    amount: 540.0,
    returnReason: 'Arrived Physically Damaged',
    damageDescription: 'Dented filter thread ring and dust specks visible behind front glass element.',
    palette: ['#06B6D4', '#3B82F6'],
  },
  {
    category: 'Electronics',
    name: 'Rugged NVMe Portable SSD 2TB',
    description: 'IP65 aluminum external solid-state drive with USB 3.2 Gen 2x2 cable.',
    amount: 189.0,
    returnReason: 'Defective / Not Functioning',
    damageDescription: 'Drive disconnects intermittently during large transfers and USB-C port is loose.',
    palette: ['#38BDF8', '#10B981'],
  },
  {
    category: 'Electronics',
    name: 'Studio ANC True Wireless Earbuds',
    description: 'Graphite wireless earbuds with Qi charging case and spatial audio.',
    amount: 199.0,
    returnReason: 'Missing Components or Accessories',
    damageDescription: 'Left earbud drains to 0% within 20 minutes; silicone medium tips missing.',
    palette: ['#8B5CF6', '#22D3EE'],
  },
  {
    category: 'Electronics',
    name: 'AMOLED GPS Multisport Smartwatch',
    description: '46mm titanium bezel fitness smartwatch with sapphire crystal display.',
    amount: 295.0,
    returnReason: 'Arrived Physically Damaged',
    damageDescription: 'Dead pixel cluster on upper-right OLED display and hairline scratch on bezel.',
    palette: ['#22D3EE', '#10B981'],
  },
  {
    category: 'Electronics',
    name: '14-in-1 Thunderbolt 4 Docking Station',
    description: 'Anodized space-gray desktop dock with 96W host charging and dual 4K HDMI.',
    amount: 239.0,
    returnReason: 'Defective / Not Functioning',
    damageDescription: 'Secondary HDMI output shows no signal and power brick runs excessively hot.',
    palette: ['#6366F1', '#22D3EE'],
  },
  {
    category: 'Electronics',
    name: 'Reference Bluetooth Studio Monitor',
    description: 'Active bookshelf speaker pair with Kevlar woofer and balanced TRS inputs.',
    amount: 265.0,
    returnReason: 'Arrived Physically Damaged',
    damageDescription: 'Crushed rear cabinet corner from transit impact and torn speaker grille cloth.',
    palette: ['#8B5CF6', '#F59E0B'],
  },
  {
    category: 'Electronics',
    name: 'Paperlight 10.3" E-Ink Tablet',
    description: 'Glare-free front-lit e-reader with electromagnetic stylus and folio cover.',
    amount: 329.0,
    returnReason: 'Cosmetic Defect / Scratches',
    damageDescription: 'Uneven warm frontlight bleeding along bottom bezel and scuffed rear casing.',
    palette: ['#06B6D4', '#6366F1'],
  },
  {
    category: 'Electronics',
    name: 'Tri-Band Wi-Fi 6E Mesh Router',
    description: 'AXE5400 high-throughput wireless router with 2.5G WAN port.',
    amount: 219.0,
    returnReason: 'Defective / Not Functioning',
    damageDescription: '6GHz radio fails to broadcast after firmware init and status LED blinks amber.',
    palette: ['#3B82F6', '#22D3EE'],
  },

  // Footwear (10)
  {
    category: 'Footwear',
    name: 'Carbon-Plate Marathon Running Shoes',
    description: 'Lightweight nitrogen-infused foam road racers in Electric Volt, UK 9.',
    amount: 195.0,
    returnReason: 'Arrived Physically Damaged',
    damageDescription: 'Midsole foam delamination near the heel counter on the right shoe.',
    palette: ['#10B981', '#22D3EE'],
  },
  {
    category: 'Footwear',
    name: 'Goodyear-Welted Suede Chelsea Boots',
    description: 'Tobacco water-resistant suede ankle boots with crepe rubber outsole, UK 8.',
    amount: 225.0,
    returnReason: 'Cosmetic Defect / Scratches',
    damageDescription: 'Deep dark scuff mark on the toe box and uneven elastic gusset stitching.',
    palette: ['#F59E0B', '#8B5CF6'],
  },
  {
    category: 'Footwear',
    name: 'Alpine GTX Trail Hiking Shoes',
    description: 'Waterproof Vibram-lugged trail runners in slate/teal, UK 10.',
    amount: 162.0,
    returnReason: 'Defective / Not Functioning',
    damageDescription: 'Top lace eyelet ripped clean through the ripstop upper on first tighten.',
    palette: ['#22D3EE', '#10B981'],
  },
  {
    category: 'Footwear',
    name: 'Full-Grain Penny Leather Loafers',
    description: 'Oxblood hand-burnished calfskin dress loafers with stacked leather heel, UK 9.',
    amount: 178.0,
    returnReason: 'Incorrect Item Delivered',
    damageDescription: 'Left shoe is UK 9 while right shoe inside box is stamped UK 8.5.',
    palette: ['#8B5CF6', '#F43F5E'],
  },
  {
    category: 'Footwear',
    name: 'High-Top Organic Canvas Trainers',
    description: 'Vulcanized rubber-sole classic court sneakers in off-white, UK 7.',
    amount: 88.0,
    returnReason: 'Arrived Physically Damaged',
    damageDescription: 'Foxing rubber tape separated at flex point on left sneaker.',
    palette: ['#38BDF8', '#8B5CF6'],
  },
  {
    category: 'Footwear',
    name: 'Arch-Support Orthopedic Walkers',
    description: 'Breathable engineered-mesh walking shoes with dual-density insole, UK 8.',
    amount: 118.0,
    returnReason: 'Missing Components or Accessories',
    damageDescription: 'Removable arch-support inserts missing from both shoes inside sealed box.',
    palette: ['#06B6D4', '#10B981'],
  },
  {
    category: 'Footwear',
    name: 'Handcrafted Kolhapuri Leather Sandals',
    description: 'Vegetable-tanned braided leather flats with cushioned footbed, UK 9.',
    amount: 74.0,
    returnReason: 'Arrived Physically Damaged',
    damageDescription: 'Toe-ring strap snapped at the sole anchor point upon wearing.',
    palette: ['#F59E0B', '#EC4899'],
  },
  {
    category: 'Footwear',
    name: 'Pro Court Hard-Surface Tennis Shoes',
    description: 'Reinforced drag-guard synthetic court shoes in navy/cyan, UK 10.',
    amount: 134.0,
    returnReason: 'Cosmetic Defect / Scratches',
    damageDescription: 'Visible glue residue along medial outsole and crushed heel counter.',
    palette: ['#3B82F6', '#22D3EE'],
  },
  {
    category: 'Footwear',
    name: 'Insulated Waterproof Winter Boots',
    description: '200g thermal-lined nubuck lace-up boots with ice-grip sole, UK 8.',
    amount: 210.0,
    returnReason: 'Defective / Not Functioning',
    damageDescription: 'Side zip slider broke off on first unzip attempt; boot cannot be fastened.',
    palette: ['#6366F1', '#38BDF8'],
  },
  {
    category: 'Footwear',
    name: 'Seamless Knit Slip-On Runners',
    description: 'Ultra-breathable Flyknit daily trainers in graphite gray, UK 9.',
    amount: 109.0,
    returnReason: 'Arrived Physically Damaged',
    damageDescription: 'Pull tab torn off heel collar and knit mesh frayed around ankle opening.',
    palette: ['#8B5CF6', '#22D3EE'],
  },

  // Bags (10)
  {
    category: 'Bags',
    name: 'Full-Grain Leather Commuter Backpack',
    description: '20L padded 16-inch laptop backpack in espresso pebble leather with YKK zippers.',
    amount: 245.0,
    returnReason: 'Arrived Physically Damaged',
    damageDescription: 'Deep diagonal scratch across front leather pocket and crooked shoulder strap.',
    palette: ['#8B5CF6', '#F59E0B'],
  },
  {
    category: 'Bags',
    name: 'Polycarbonate Hardshell Cabin Spinner',
    description: '38L TSA-locked carry-on suitcase with 360-degree Hinomoto silent wheels.',
    amount: 268.0,
    returnReason: 'Arrived Physically Damaged',
    damageDescription: 'Cracked rear wheel housing and telescoping handle jams at mid-height.',
    palette: ['#22D3EE', '#6366F1'],
  },
  {
    category: 'Bags',
    name: 'Structured Vegan Leather Tote Bag',
    description: 'Everyday work tote with detachable crossbody strap and center zip divider.',
    amount: 132.0,
    returnReason: 'Missing Components or Accessories',
    damageDescription: 'Detachable shoulder strap and protective dust bag missing from carton.',
    palette: ['#EC4899', '#8B5CF6'],
  },
  {
    category: 'Bags',
    name: 'Weatherproof 9L Camera Sling Bag',
    description: 'Ripstop nylon photography sling with modular padded dividers and tripod straps.',
    amount: 149.0,
    returnReason: 'Defective / Not Functioning',
    damageDescription: 'Main weather-sealed zipper tracks split apart behind slider.',
    palette: ['#06B6D4', '#10B981'],
  },
  {
    category: 'Bags',
    name: 'Waxed Canvas Messenger Satchel',
    description: 'Heritage 15-inch waxed canvas briefcase with antique brass buckles.',
    amount: 158.0,
    returnReason: 'Cosmetic Defect / Scratches',
    damageDescription: 'Uneven wax coating blotches and rusted rivet on rear luggage pass-through.',
    palette: ['#F59E0B', '#38BDF8'],
  },
  {
    category: 'Bags',
    name: '45L Weekender Canvas Duffel Holdall',
    description: 'Carry-on travel duffel with ventilated shoe compartment and leather handles.',
    amount: 142.0,
    returnReason: 'Arrived Physically Damaged',
    damageDescription: 'Seam ripped 4 cm along the shoe compartment interior lining.',
    palette: ['#3B82F6', '#10B981'],
  },
  {
    category: 'Bags',
    name: 'RFID Anti-Theft Crossbody Organizer',
    description: 'Compact ballistic nylon travel sling with hidden passport sleeve.',
    amount: 84.0,
    returnReason: 'Defective / Not Functioning',
    damageDescription: 'Magnetic Fidlock clasp fails to lock under light tension.',
    palette: ['#8B5CF6', '#22D3EE'],
  },
  {
    category: 'Bags',
    name: 'Slim Executive 16" Laptop Briefcase',
    description: 'Water-resistant twill briefcase with shock-absorbing corner bumpers.',
    amount: 124.0,
    returnReason: 'Arrived Physically Damaged',
    damageDescription: 'Torn top grab handle stitching exposing interior foam core.',
    palette: ['#6366F1', '#22D3EE'],
  },
  {
    category: 'Bags',
    name: 'Quilted Nylon Shoulder Carryall',
    description: 'Featherweight puffer-style shoulder bag in midnight plum with internal bottle pocket.',
    amount: 116.0,
    returnReason: 'Cosmetic Defect / Scratches',
    damageDescription: 'Quilting thread snapped across upper front panel leaving loose puff section.',
    palette: ['#A855F7', '#EC4899'],
  },
  {
    category: 'Bags',
    name: 'Convertible 32L Alpine Daypack',
    description: 'Hydration-compatible hiking backpack with breathable trampoline mesh backpanel.',
    amount: 175.0,
    returnReason: 'Arrived Physically Damaged',
    damageDescription: 'Sternum strap buckle cracked in half and hip-belt pocket mesh torn.',
    palette: ['#10B981', '#22D3EE'],
  },

  // Accessories (10)
  {
    category: 'Accessories',
    name: 'Polarized Titanium Aviator Sunglasses',
    description: 'Featherlight beta-titanium frames with anti-reflective green polarized lenses.',
    amount: 165.0,
    returnReason: 'Arrived Physically Damaged',
    damageDescription: 'Left temple hinge is bent 15 degrees outward and lens coating has hairline scratch.',
    palette: ['#22D3EE', '#8B5CF6'],
  },
  {
    category: 'Accessories',
    name: 'Automatic Stainless Steel Chronograph',
    description: '41mm sapphire-crystal mechanical wristwatch with exhibition caseback.',
    amount: 420.0,
    returnReason: 'Defective / Not Functioning',
    damageDescription: 'Chronograph reset pusher sticks and watch loses 4 minutes per hour.',
    palette: ['#8B5CF6', '#38BDF8'],
  },
  {
    category: 'Accessories',
    name: 'Reversible Italian Calfskin Belt',
    description: 'Black/cognac full-grain dress belt with brushed gunmetal twist buckle, 34".',
    amount: 89.0,
    returnReason: 'Cosmetic Defect / Scratches',
    damageDescription: 'Gunmetal buckle face arrived deeply scratched and leather edge paint peeling.',
    palette: ['#F59E0B', '#8B5CF6'],
  },
  {
    category: 'Accessories',
    name: 'Forged Carbon RFID Slim Cardholder',
    description: 'Machined carbon-fiber minimalist wallet with quick-eject thumb trigger.',
    amount: 76.0,
    returnReason: 'Defective / Not Functioning',
    damageDescription: 'Card-ejection lever jams when holding more than 4 cards.',
    palette: ['#64748B', '#22D3EE'],
  },
  {
    category: 'Accessories',
    name: 'Hand-Rolled Mulberry Silk Scarf',
    description: '90x90cm geometric-print 100% mulberry silk square scarf in sapphire/gold.',
    amount: 118.0,
    returnReason: 'Arrived Physically Damaged',
    damageDescription: 'Snagged silk thread run extending 6 cm from corner hand-rolled hem.',
    palette: ['#3B82F6', '#F59E0B'],
  },
  {
    category: 'Accessories',
    name: 'Milanese Titanium Watch Strap (45mm)',
    description: 'Woven stainless-titanium mesh strap with micro-adjustable magnetic clasp.',
    amount: 69.0,
    returnReason: 'Incorrect Item Delivered',
    damageDescription: 'Received 41mm lug adapter size instead of ordered 45mm compatible version.',
    palette: ['#22D3EE', '#10B981'],
  },
  {
    category: 'Accessories',
    name: 'Brushed Sterling Cufflinks & Tie Bar',
    description: 'Engraved rhodium-plated formal accessory box set.',
    amount: 94.0,
    returnReason: 'Missing Components or Accessories',
    damageDescription: 'Presentation box contained tie bar only; both cufflinks were absent.',
    palette: ['#8B5CF6', '#06B6D4'],
  },
  {
    category: 'Accessories',
    name: 'Ceramic-Lined Insulated Tumbler 16oz',
    description: 'Vacuum-sealed matte slate coffee tumbler with leakproof sip lid.',
    amount: 42.0,
    returnReason: 'Arrived Physically Damaged',
    damageDescription: 'Dented lower stainless rim causing wobble and chipped ceramic interior glaze.',
    palette: ['#10B981', '#38BDF8'],
  },
  {
    category: 'Accessories',
    name: 'Handcrafted Acetate Blue-Light Glasses',
    description: 'Tortoiseshell Italian cellulose acetate frames with spring hinges.',
    amount: 110.0,
    returnReason: 'Arrived Physically Damaged',
    damageDescription: 'Right nose-pad arm misaligned and anti-blue-light film shows edge bubbling.',
    palette: ['#F59E0B', '#8B5CF6'],
  },
  {
    category: 'Accessories',
    name: 'Saffiano Leather Dual Watch Roll',
    description: 'Snap-button travel watch organizer with removable suede cushions.',
    amount: 128.0,
    returnReason: 'Cosmetic Defect / Scratches',
    damageDescription: 'Left suede cushion stitching unraveling and snap button does not align cleanly.',
    palette: ['#6366F1', '#EC4899'],
  },
];

// Deterministic status & AI assessment plan across all 50 claims
const STATUS_PLAN: DemoClaimStatus[] = [
  // First 6 claims belong to primary Demo Customer (Aarav Sharma) — covering every customer flow
  'Refund Completed',
  'Refund Processing',
  'Accepted',
  'Additional Evidence Requested',
  'Manual Review Required',
  'Rejected',
  // Remaining 44 claims distributed cleanly across all statuses
  'Submitted',
  'Submitted',
  'Submitted',
  'Submitted',
  'Submitted',
  'AI Verification Pending',
  'AI Verification Pending',
  'AI Verification Pending',
  'AI Verification Pending',
  'AI Verification Pending',
  'Manual Review Required',
  'Manual Review Required',
  'Manual Review Required',
  'Manual Review Required',
  'Manual Review Required',
  'Manual Review Required',
  'Additional Evidence Requested',
  'Additional Evidence Requested',
  'Additional Evidence Requested',
  'Additional Evidence Requested',
  'Additional Evidence Requested',
  'Accepted',
  'Accepted',
  'Accepted',
  'Accepted',
  'Accepted',
  'Refund Processing',
  'Refund Processing',
  'Refund Processing',
  'Refund Processing',
  'Refund Processing',
  'Refund Completed',
  'Refund Completed',
  'Refund Completed',
  'Refund Completed',
  'Refund Completed',
  'Refund Completed',
  'Refund Completed',
  'Rejected',
  'Rejected',
  'Rejected',
  'Rejected',
  'Rejected',
  'Rejected',
];

const AI_PLAN: CombinedAssessmentLabel[] = [
  // Aarav Sharma's 6 claims
  'Likely Genuine',
  'Likely Genuine',
  'Likely Genuine',
  'Uncertain – Manual Review Required',
  'Uncertain – Manual Review Required',
  'Likely AI-Generated',
  // 44 remaining claims: mix of Likely Genuine, Likely AI-Generated, Uncertain
  'Likely Genuine',
  'Uncertain – Manual Review Required',
  'Likely Genuine',
  'Likely AI-Generated',
  'Likely Genuine',
  'Likely Genuine',
  'Uncertain – Manual Review Required',
  'Likely Genuine',
  'Likely AI-Generated',
  'Uncertain – Manual Review Required',
  'Uncertain – Manual Review Required',
  'Likely AI-Generated',
  'Uncertain – Manual Review Required',
  'Likely Genuine',
  'Likely AI-Generated',
  'Uncertain – Manual Review Required',
  'Uncertain – Manual Review Required',
  'Likely Genuine',
  'Uncertain – Manual Review Required',
  'Likely AI-Generated',
  'Uncertain – Manual Review Required',
  'Likely Genuine',
  'Likely Genuine',
  'Likely Genuine',
  'Likely Genuine',
  'Likely Genuine',
  'Likely Genuine',
  'Likely Genuine',
  'Likely Genuine',
  'Likely Genuine',
  'Likely Genuine',
  'Likely Genuine',
  'Likely Genuine',
  'Likely Genuine',
  'Likely Genuine',
  'Likely Genuine',
  'Likely Genuine',
  'Likely Genuine',
  'Likely AI-Generated',
  'Likely AI-Generated',
  'Likely AI-Generated',
  'Likely AI-Generated',
  'Likely AI-Generated',
  'Likely AI-Generated',
];

// Spread across 6 months (5 = 5 months ago ... 0 = current month) with healthy current & prior month volume
const MONTH_BUCKET_PLAN: number[] = [
  0, 1, 2, 0, 1, 3, // Aarav's 6 claims
  0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, // current month (12 + 2 = 14)
  1, 1, 1, 1, 1, 1, 1, 1, 1, 1, // last month (10 + 2 = 12)
  2, 2, 2, 2, 2, 2, 2, 2, // 2 months ago (8 + 1 = 9)
  3, 3, 3, 3, 3, 3, // 3 months ago (6 + 1 = 7)
  4, 4, 4, 4, // 4 months ago (4)
  5, 5, 5, 5, // 5 months ago (4)
];

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function buildSqlTimestamp(monthsAgo: number, dayIndex: number, hour = 11): string {
  const now = new Date();
  const year = now.getUTCFullYear();
  const month = now.getUTCMonth() - monthsAgo;
  const maxDay = monthsAgo === 0 ? Math.max(1, now.getUTCDate() - 1) : 26;
  const day = Math.min(Math.max(1, (dayIndex % maxDay) + 1), maxDay);
  const dt = new Date(Date.UTC(year, month, day, hour % 24, (dayIndex * 13) % 55, 0));
  return dt.toISOString().slice(0, 19).replace('T', ' ');
}

function buildCategoryVector(category: DemoCategory, viewType: DemoViewType, c1: string, c2: string): string {
  const angleShift =
    viewType === 'front' ? '0' : viewType === 'back' ? '8' : viewType === 'side' ? '-10' : '4';

  const damageOverlay =
    viewType === 'damaged'
      ? `
      <g transform="translate(390, 210)">
        <circle cx="0" cy="0" r="46" fill="none" stroke="#F43F5E" stroke-width="2.5" stroke-dasharray="6 4"/>
        <circle cx="0" cy="0" r="22" fill="#F43F5E" fill-opacity="0.16"/>
        <path d="M-12,-10 L4,2 L-4,8 L14,16" fill="none" stroke="#FB7185" stroke-width="3" stroke-linecap="round"/>
        <rect x="-54" y="54" width="108" height="22" rx="4" fill="#0B1120" stroke="#F43F5E" stroke-width="1"/>
        <text x="0" y="69" text-anchor="middle" fill="#FDA4AF" font-family="monospace" font-size="10" font-weight="bold">DEFECT ZONE</text>
      </g>`
      : '';

  let shape = '';
  if (category === 'Electronics') {
    shape = `
      <g transform="translate(${angleShift}, 0)">
        <path d="M235,235 C235,145 365,145 365,235" fill="none" stroke="${c1}" stroke-width="16" stroke-linecap="round"/>
        <rect x="208" y="218" width="42" height="78" rx="18" fill="#1E293B" stroke="${c2}" stroke-width="3"/>
        <rect x="350" y="218" width="42" height="78" rx="18" fill="#1E293B" stroke="${c2}" stroke-width="3"/>
        <rect x="220" y="232" width="18" height="50" rx="9" fill="${c1}" fill-opacity="0.35"/>
        <rect x="362" y="232" width="18" height="50" rx="9" fill="${c1}" fill-opacity="0.35"/>
      </g>`;
  } else if (category === 'Clothing') {
    shape = `
      <g transform="translate(${angleShift}, 0)">
        <path d="M250,150 L282,135 L318,135 L350,150 L398,195 L372,226 L348,204 L348,315 L252,315 L252,204 L228,226 L202,195 Z"
              fill="#1E293B" stroke="${c1}" stroke-width="3" stroke-linejoin="round"/>
        <path d="M282,135 L300,175 L318,135" fill="none" stroke="${c2}" stroke-width="2.5"/>
        <line x1="300" y1="175" x2="300" y2="315" stroke="${c2}" stroke-width="2" stroke-dasharray="4 4"/>
      </g>`;
  } else if (category === 'Footwear') {
    shape = `
      <g transform="translate(${angleShift}, 0)">
        <path d="M195,275 L220,210 L265,220 L305,188 L355,235 L408,248 C418,252 422,268 410,278 L195,278 Z"
              fill="#1E293B" stroke="${c1}" stroke-width="3" stroke-linejoin="round"/>
        <path d="M192,278 L414,278 L408,295 L196,295 Z" fill="${c2}" fill-opacity="0.28" stroke="${c2}" stroke-width="2.5"/>
        <line x1="278" y1="212" x2="315" y2="232" stroke="#CBD5E1" stroke-width="3" stroke-linecap="round"/>
        <line x1="292" y1="202" x2="328" y2="222" stroke="#CBD5E1" stroke-width="3" stroke-linecap="round"/>
      </g>`;
  } else if (category === 'Bags') {
    shape = `
      <g transform="translate(${angleShift}, 0)">
        <path d="M265,165 C265,132 335,132 335,165" fill="none" stroke="${c2}" stroke-width="7" stroke-linecap="round"/>
        <rect x="225" y="165" width="150" height="145" rx="18" fill="#1E293B" stroke="${c1}" stroke-width="3"/>
        <rect x="248" y="218" width="104" height="62" rx="10" fill="#0F172A" stroke="${c2}" stroke-width="2"/>
        <line x1="248" y1="236" x2="352" y2="236" stroke="${c1}" stroke-width="2"/>
      </g>`;
  } else {
    shape = `
      <g transform="translate(${angleShift}, 0)">
        <circle cx="300" cy="228" r="68" fill="#1E293B" stroke="${c1}" stroke-width="4"/>
        <circle cx="300" cy="228" r="50" fill="#0F172A" stroke="${c2}" stroke-width="2"/>
        <line x1="300" y1="228" x2="300" y2="190" stroke="${c2}" stroke-width="3" stroke-linecap="round"/>
        <line x1="300" y1="228" x2="328" y2="240" stroke="#E2E8F0" stroke-width="3" stroke-linecap="round"/>
        <rect x="278" y="132" width="44" height="30" rx="6" fill="#1E293B" stroke="${c1}" stroke-width="2"/>
        <rect x="278" y="294" width="44" height="30" rx="6" fill="#1E293B" stroke="${c1}" stroke-width="2"/>
      </g>`;
  }

  return `${shape}${damageOverlay}`;
}

function createDemoSvgFile(
  filename: string,
  opts: {
    claimCode: string;
    productName: string;
    category: DemoCategory;
    viewType: DemoViewType;
    palette: [string, string];
  }
): number {
  const [c1, c2] = opts.palette;
  const viewLabel =
    opts.viewType === 'front'
      ? 'FRONT VIEW'
      : opts.viewType === 'back'
      ? 'BACK / LABEL VIEW'
      : opts.viewType === 'side'
      ? 'SIDE PROFILE'
      : 'DAMAGE CLOSE-UP';

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="450" viewBox="0 0 600 450">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#0B1120"/>
      <stop offset="100%" stop-color="#111827"/>
    </linearGradient>
    <radialGradient id="spot" cx="50%" cy="48%" r="48%">
      <stop offset="0%" stop-color="${c1}" stop-opacity="0.22"/>
      <stop offset="100%" stop-color="#0B1120" stop-opacity="0"/>
    </radialGradient>
    <pattern id="grid" width="30" height="30" patternUnits="userSpaceOnUse">
      <path d="M 30 0 L 0 0 0 30" fill="none" stroke="#1E293B" stroke-width="0.8"/>
    </pattern>
  </defs>
  <rect width="600" height="450" fill="url(#bg)"/>
  <rect width="600" height="450" fill="url(#grid)" opacity="0.7"/>
  <rect width="600" height="450" fill="url(#spot)"/>
  <rect x="18" y="18" width="564" height="414" rx="14" fill="none" stroke="#1E293B" stroke-width="1.5"/>

  <rect x="34" y="34" width="110" height="24" rx="6" fill="#0F172A" stroke="#334155" stroke-width="1"/>
  <text x="89" y="50" text-anchor="middle" fill="#22D3EE" font-family="monospace" font-size="11" font-weight="bold">DEMO DATA</text>

  <rect x="424" y="34" width="142" height="24" rx="6" fill="#0F172A" stroke="${c1}" stroke-opacity="0.5" stroke-width="1"/>
  <text x="495" y="50" text-anchor="middle" fill="#E2E8F0" font-family="monospace" font-size="10" font-weight="bold">${escapeXml(viewLabel)}</text>

  ${buildCategoryVector(opts.category, opts.viewType, c1, c2)}

  <rect x="34" y="352" width="532" height="62" rx="10" fill="#0F172A" fill-opacity="0.9" stroke="#1E293B" stroke-width="1"/>
  <text x="50" y="376" fill="#F8FAFC" font-family="sans-serif" font-size="14" font-weight="bold">${escapeXml(opts.productName)}</text>
  <text x="50" y="398" fill="#94A3B8" font-family="monospace" font-size="11">${escapeXml(opts.claimCode)} · ${escapeXml(opts.category.toUpperCase())} · SAMPLE PRODUCT PLACEHOLDER</text>
</svg>`;

  fs.mkdirSync(config.uploadDir, { recursive: true });
  const targetPath = path.join(config.uploadDir, filename);
  fs.writeFileSync(targetPath, svg, 'utf-8');
  return Buffer.byteLength(svg, 'utf-8');
}

function removeExistingDemoUploadFiles(): void {
  if (!fs.existsSync(config.uploadDir)) return;
  const files = fs.readdirSync(config.uploadDir);
  for (const file of files) {
    if (file.startsWith('demo-tl-')) {
      const fullPath = path.join(config.uploadDir, file);
      if (fs.existsSync(fullPath)) {
        fs.unlinkSync(fullPath);
      }
    }
  }
}

export function resetAndReloadDemoData(): {
  customers: number;
  claims: number;
  images: number;
  refunds: number;
  notifications: number;
} {
  removeExistingDemoUploadFiles();

  const adminRow = db
    .prepare("SELECT id FROM users WHERE role = 'admin' ORDER BY id ASC LIMIT 1")
    .get() as { id: number } | undefined;

  if (!adminRow) {
    throw new Error('Administrator account not initialized.');
  }

  const customerPasswordHash = bcrypt.hashSync(config.demoCustomer.password, 10);

  const tx = db.transaction(() => {
    // Delete all existing demo records cleanly (never touches is_demo = 0 real data)
    db.prepare('DELETE FROM notifications WHERE is_demo = 1').run();
    db.prepare('DELETE FROM refunds WHERE is_demo = 1').run();
    db.prepare('DELETE FROM admin_reviews WHERE is_demo = 1').run();
    db.prepare('DELETE FROM ai_detection_results WHERE is_demo = 1').run();
    db.prepare('DELETE FROM uploaded_images WHERE is_demo = 1').run();
    db.prepare('DELETE FROM claims WHERE is_demo = 1').run();
    db.prepare("DELETE FROM users WHERE role = 'customer' AND is_demo = 1").run();

    const insertUser = db.prepare(
      `INSERT INTO users (full_name, email, password_hash, role, phone, address, is_demo, created_at, updated_at)
       VALUES (?, ?, ?, 'customer', ?, ?, 1, ?, ?)`
    );

    const customerIds: number[] = [];
    for (const cust of DEMO_CUSTOMERS) {
      const ts = buildSqlTimestamp(cust.monthsAgo, cust.dayOffset, 9);
      const res = insertUser.run(
        cust.full_name,
        cust.email,
        customerPasswordHash,
        cust.phone,
        cust.address,
        ts,
        ts
      );
      customerIds.push(Number(res.lastInsertRowid));
    }

    const insertClaim = db.prepare(
      `INSERT INTO claims (
        claim_code, customer_id, product_name, product_category, product_description,
        purchase_date, return_reason, damage_description, claim_amount,
        status, overall_ai_assessment, overall_confidence_score, is_demo, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`
    );

    const insertImage = db.prepare(
      `INSERT INTO uploaded_images (claim_id, view_type, file_path, original_filename, mime_type, file_size, is_demo, uploaded_at)
       VALUES (?, ?, ?, ?, 'image/svg+xml', ?, 1, ?)`
    );

    const insertDetection = db.prepare(
      `INSERT INTO ai_detection_results (
        image_id, claim_id,
        smaug_available, smaug_prediction, smaug_confidence, smaug_explanation,
        univfd_available, univfd_prediction, univfd_confidence, univfd_explanation,
        combined_assessment, combined_confidence, decision_rule_notes, model_status_message,
        is_demo, verified_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`
    );

    const insertReview = db.prepare(
      `INSERT INTO admin_reviews (claim_id, admin_id, decision, reason, remarks, is_demo, reviewed_at)
       VALUES (?, ?, ?, ?, ?, 1, ?)`
    );

    const insertRefund = db.prepare(
      `INSERT INTO refunds (claim_id, customer_id, refund_amount, refund_status, transaction_ref, notes, is_demo, initiated_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)`
    );

    const insertNotification = db.prepare(
      `INSERT INTO notifications (user_id, claim_id, title, message, type, is_read, is_demo, created_at)
       VALUES (?, ?, ?, ?, ?, ?, 1, ?)`
    );

    let totalImages = 0;
    let totalRefunds = 0;
    let totalNotifications = 0;

    // Welcome notification for primary demo customer
    insertNotification.run(
      customerIds[0],
      null,
      '[DEMO DATA] Welcome Aarav Sharma',
      'Sample customer portal loaded with realistic demonstration return claims, simulated AI reports, and refund records.',
      'info',
      1,
      buildSqlTimestamp(5, 2, 10)
    );
    totalNotifications += 1;

    // Customer ownership assignment: first 6 claims belong to Aarav Sharma; claims 7..50 distributed across customers 2..18 (leaving 19 & 20 with 0 claims)
    for (let i = 0; i < 50; i++) {
      const product = PRODUCT_CATALOG[i];
      const status = STATUS_PLAN[i];
      const aiAssessment = AI_PLAN[i];
      const monthsAgo = MONTH_BUCKET_PLAN[i];
      const claimCode = `TL-DEMO-${String(i + 1).padStart(4, '0')}`;
      const customerIndex = i < 6 ? 0 : 1 + ((i - 6) % 17);
      const customerId = customerIds[customerIndex];

      const createdTs = buildSqlTimestamp(monthsAgo, (i * 3) % 25 + 1, 10 + (i % 9));
      const updatedTs = buildSqlTimestamp(Math.max(0, monthsAgo), ((i * 3) % 25) + 2, 15);
      const purchaseDate = buildSqlTimestamp(Math.min(5, monthsAgo + 1), (i % 20) + 1, 12).slice(0, 10);

      let overallConfidence: number | null = null;
      if (aiAssessment === 'Likely Genuine') {
        overallConfidence = Number((0.86 + ((i % 10) * 0.011)).toFixed(4));
      } else if (aiAssessment === 'Likely AI-Generated') {
        overallConfidence = Number((0.83 + ((i % 9) * 0.012)).toFixed(4));
      } else if (aiAssessment === 'Uncertain – Manual Review Required') {
        overallConfidence = Number((0.52 + ((i % 8) * 0.019)).toFixed(4));
      }

      const claimRes = insertClaim.run(
        claimCode,
        customerId,
        product.name,
        product.category,
        `[DEMO DATA] ${product.description}`,
        purchaseDate,
        product.returnReason,
        product.damageDescription,
        product.amount,
        status,
        aiAssessment,
        overallConfidence,
        createdTs,
        updatedTs
      );
      const claimId = Number(claimRes.lastInsertRowid);

      // Attach 2 or 3 sample images per claim (~125 images total)
      const views: DemoViewType[] =
        i % 3 === 0 ? ['front', 'back', 'damaged'] : i % 2 === 0 ? ['front', 'side', 'damaged'] : ['front', 'damaged'];

      for (let vIdx = 0; vIdx < views.length; vIdx++) {
        const viewType = views[vIdx];
        const filename = `demo-tl-${String(i + 1).padStart(4, '0')}-${viewType}.svg`;
        const fileSize = createDemoSvgFile(filename, {
          claimCode,
          productName: product.name,
          category: product.category,
          viewType,
          palette: product.palette,
        });

        const imgRes = insertImage.run(
          claimId,
          viewType,
          filename,
          `${claimCode.toLowerCase()}-${viewType}.svg`,
          fileSize,
          createdTs
        );
        const imageId = Number(imgRes.lastInsertRowid);
        totalImages += 1;

        // Simulated AI detection output for each image (clearly labelled SIMULATED)
        let smaugPred: 'Genuine' | 'AI-Generated' = 'Genuine';
        let univfdPred: 'Genuine' | 'AI-Generated' = 'Genuine';
        let smaugConf = 0.91;
        let univfdConf = 0.89;
        let smaugExp = '';
        let univfdExp = '';
        let ruleNotes = '';

        if (aiAssessment === 'Likely Genuine') {
          smaugPred = 'Genuine';
          univfdPred = 'Genuine';
          smaugConf = Number((0.88 + ((i + vIdx) % 8) * 0.01).toFixed(4));
          univfdConf = Number((0.86 + ((i + vIdx) % 9) * 0.01).toFixed(4));
          smaugExp = `[SIMULATED DEMO DATA] Natural sensor noise & consistent compression patterns observed on ${viewType} frame (sample simulation only; Smaug not active).`;
          univfdExp = `[SIMULATED DEMO DATA] Feature distribution aligns with authentic camera capture (sample simulation only; UnivFD not active).`;
          ruleNotes = `[SIMULATED DEMO DATA] Simulated agreement: Both sample checks indicated Genuine. Not produced by live Smaug/UnivFD models.`;
        } else if (aiAssessment === 'Likely AI-Generated') {
          smaugPred = 'AI-Generated';
          univfdPred = 'AI-Generated';
          smaugConf = Number((0.85 + ((i + vIdx) % 9) * 0.011).toFixed(4));
          univfdConf = Number((0.83 + ((i + vIdx) % 8) * 0.012).toFixed(4));
          smaugExp = `[SIMULATED DEMO DATA] Synthetic high-frequency spectral artifacts flagged around defect region on ${viewType} view (sample simulation only; Smaug not active).`;
          univfdExp = `[SIMULATED DEMO DATA] Diffusion texture signature flagged in embedding space (sample simulation only; UnivFD not active).`;
          ruleNotes = `[SIMULATED DEMO DATA] Simulated agreement: Flagged Likely AI-Generated for demonstration. Escalated to human review.`;
        } else {
          smaugPred = vIdx % 2 === 0 ? 'Genuine' : 'AI-Generated';
          univfdPred = vIdx % 2 === 0 ? 'AI-Generated' : 'Genuine';
          smaugConf = Number((0.55 + ((i + vIdx) % 7) * 0.02).toFixed(4));
          univfdConf = Number((0.53 + ((i + vIdx) % 6) * 0.02).toFixed(4));
          smaugExp = `[SIMULATED DEMO DATA] Moderate confidence score due to mixed lighting on ${viewType} angle (sample simulation only; Smaug not active).`;
          univfdExp = `[SIMULATED DEMO DATA] Inconclusive visual artifacts; models disagree in sample scenario (sample simulation only; UnivFD not active).`;
          ruleNotes = `[SIMULATED DEMO DATA] Disagreement / moderate confidence simulated to demonstrate Manual Review escalation.`;
        }

        insertDetection.run(
          imageId,
          claimId,
          1,
          smaugPred,
          smaugConf,
          smaugExp,
          1,
          univfdPred,
          univfdConf,
          univfdExp,
          aiAssessment,
          Number(((smaugConf + univfdConf) / 2).toFixed(4)),
          ruleNotes,
          'SIMULATED DEMO DATA — Sample AI Report (Smaug/UnivFD Not Active)',
          createdTs
        );
      }

      // Admin reviews, refunds & notifications aligned to status
      if (status === 'Submitted') {
        insertNotification.run(
          customerId,
          claimId,
          `[DEMO DATA] Claim ${claimCode} Submitted`,
          `Return claim for "${product.name}" was received and queued for review.`,
          'info',
          0,
          createdTs
        );
        totalNotifications += 1;
      } else if (status === 'AI Verification Pending') {
        insertNotification.run(
          customerId,
          claimId,
          `[DEMO DATA] Verification Pending (${claimCode})`,
          `Your uploaded images for "${product.name}" are awaiting simulated verification review.`,
          'info',
          1,
          createdTs
        );
        totalNotifications += 1;
      } else if (status === 'Manual Review Required') {
        insertNotification.run(
          customerId,
          claimId,
          `[DEMO DATA] Manual Review Queued (${claimCode})`,
          `Claim for "${product.name}" is in the administrator review queue (${aiAssessment} · SIMULATED).`,
          'warning',
          customerIndex === 0 ? 0 : 1,
          updatedTs
        );
        totalNotifications += 1;
      } else if (status === 'Additional Evidence Requested') {
        const remark = 'Please upload a clearer close-up photo showing the serial sticker and defect under bright daylight.';
        insertReview.run(
          claimId,
          adminRow.id,
          'Additional Evidence Requested',
          '',
          `[DEMO DATA] ${remark}`,
          updatedTs
        );
        insertNotification.run(
          customerId,
          claimId,
          `[DEMO DATA] Additional Evidence Requested (${claimCode})`,
          `Administrator requested additional evidence for "${product.name}": ${remark}`,
          'warning',
          0,
          updatedTs
        );
        totalNotifications += 1;
      } else if (status === 'Rejected') {
        const reason =
          aiAssessment === 'Likely AI-Generated'
            ? 'Submitted damage photo exhibited synthetic artifacts inconsistent with physical product wear.'
            : 'Product serial tag did not match original order invoice and damage was outside return policy window.';
        insertReview.run(
          claimId,
          adminRow.id,
          'Rejected',
          `[DEMO DATA] ${reason}`,
          'Reviewed and rejected during demonstration audit.',
          updatedTs
        );
        insertNotification.run(
          customerId,
          claimId,
          `[DEMO DATA] Claim ${claimCode} Rejected`,
          `Your return claim for "${product.name}" was rejected. Reason: ${reason}`,
          'error',
          customerIndex === 0 ? 0 : 1,
          updatedTs
        );
        totalNotifications += 1;
      } else if (status === 'Accepted' || status === 'Refund Processing' || status === 'Refund Completed') {
        insertReview.run(
          claimId,
          adminRow.id,
          'Accepted',
          '',
          `[DEMO DATA] Verified return eligibility for ${product.name}. Approved for simulated refund.`,
          updatedTs
        );

        const refundStatus =
          status === 'Accepted'
            ? 'Pending'
            : status === 'Refund Processing'
            ? 'Processing'
            : 'Completed';

        const refundRef = `DEMO-SIM-${String(i + 1).padStart(4, '0')}`;
        insertRefund.run(
          claimId,
          customerId,
          product.amount,
          refundStatus,
          refundRef,
          `[DEMO DATA] Simulated refund (${refundStatus}) for demonstration.`,
          createdTs,
          updatedTs
        );
        totalRefunds += 1;

        insertNotification.run(
          customerId,
          claimId,
          `[DEMO DATA] Claim ${claimCode} Accepted · Refund ${refundStatus}`,
          `Your return claim for "${product.name}" ($${product.amount.toFixed(2)}) was approved. Simulated refund status: ${refundStatus}.`,
          'success',
          refundStatus === 'Pending' && customerIndex === 0 ? 0 : 1,
          updatedTs
        );
        totalNotifications += 1;
      }
    }

    setSetting('demo_mode_enabled', '1');
    setSetting('demo_data_cleared', '0');

    return {
      customers: customerIds.length,
      claims: 50,
      images: totalImages,
      refunds: totalRefunds,
      notifications: totalNotifications,
    };
  });

  return tx();
}

export function clearDemoData(): void {
  removeExistingDemoUploadFiles();
  const tx = db.transaction(() => {
    db.prepare('DELETE FROM notifications WHERE is_demo = 1').run();
    db.prepare('DELETE FROM refunds WHERE is_demo = 1').run();
    db.prepare('DELETE FROM admin_reviews WHERE is_demo = 1').run();
    db.prepare('DELETE FROM ai_detection_results WHERE is_demo = 1').run();
    db.prepare('DELETE FROM uploaded_images WHERE is_demo = 1').run();
    db.prepare('DELETE FROM claims WHERE is_demo = 1').run();
    db.prepare("DELETE FROM users WHERE role = 'customer' AND is_demo = 1").run();
    setSetting('demo_mode_enabled', '0');
    setSetting('demo_data_cleared', '1');
  });
  tx();
}

export function seedDemoDataIfNeeded(): void {
  const cleared = getSetting('demo_data_cleared', '0');
  if (cleared === '1') return;

  const existingDemoClaims = db
    .prepare('SELECT COUNT(*) as total FROM claims WHERE is_demo = 1')
    .get() as { total: number };
  const existingDemoCustomers = db
    .prepare("SELECT COUNT(*) as total FROM users WHERE role = 'customer' AND is_demo = 1")
    .get() as { total: number };

  if (existingDemoClaims.total === 50 && existingDemoCustomers.total === 20) {
    return;
  }

  resetAndReloadDemoData();
}

export function getDemoStatus() {
  const demoCustomers = (
    db
      .prepare("SELECT COUNT(*) as total FROM users WHERE role = 'customer' AND is_demo = 1")
      .get() as { total: number }
  ).total;
  const demoClaims = (
    db.prepare('SELECT COUNT(*) as total FROM claims WHERE is_demo = 1').get() as { total: number }
  ).total;
  const demoImages = (
    db
      .prepare('SELECT COUNT(*) as total FROM uploaded_images WHERE is_demo = 1')
      .get() as { total: number }
  ).total;
  const demoRefunds = (
    db.prepare('SELECT COUNT(*) as total FROM refunds WHERE is_demo = 1').get() as { total: number }
  ).total;

  const realCustomers = (
    db
      .prepare("SELECT COUNT(*) as total FROM users WHERE role = 'customer' AND is_demo = 0")
      .get() as { total: number }
  ).total;
  const realClaims = (
    db.prepare('SELECT COUNT(*) as total FROM claims WHERE is_demo = 0').get() as { total: number }
  ).total;
  const realImages = (
    db
      .prepare('SELECT COUNT(*) as total FROM uploaded_images WHERE is_demo = 0')
      .get() as { total: number }
  ).total;
  const realRefunds = (
    db.prepare('SELECT COUNT(*) as total FROM refunds WHERE is_demo = 0').get() as { total: number }
  ).total;

  return {
    demoModeEnabled: getSetting('demo_mode_enabled', '1') === '1',
    hasDemoData: demoClaims > 0 || demoCustomers > 0,
    demoCounts: {
      customers: demoCustomers,
      claims: demoClaims,
      images: demoImages,
      refunds: demoRefunds,
    },
    realCounts: {
      customers: realCustomers,
      claims: realClaims,
      images: realImages,
      refunds: realRefunds,
    },
  };
}
