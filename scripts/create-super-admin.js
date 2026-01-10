/**
 * Script to create alexkwitko@gmail.com as super admin
 * 
 * Usage: node scripts/create-super-admin.js [password]
 * 
 * If password is not provided, you'll be prompted to enter it.
 */

const { createClient } = require('@supabase/supabase-js')
const readline = require('readline')
require('dotenv').config({ path: '.env' })

const SUPABASE_URL = process.env.SUPABASE_URL
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY

if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
  console.error('❌ Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY in .env file')
  process.exit(1)
}

const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
  auth: {
    autoRefreshToken: false,
    persistSession: false
  }
})

async function createSuperAdmin(password) {
  const email = 'alexkwitko@gmail.com'

  try {
    console.log('🔍 Checking if user exists...')
    
    // Check if user already exists
    const { data: existingUsers, error: listError } = await supabase.auth.admin.listUsers()
    
    if (listError) {
      console.error('❌ Error listing users:', listError.message)
      process.exit(1)
    }

    const existingUser = existingUsers.users.find(u => u.email === email)

    let userId

    if (existingUser) {
      console.log('✅ User already exists:', email)
      userId = existingUser.id
    } else {
      console.log('📝 Creating new user...')
      
      if (!password) {
        console.error('❌ Password is required to create a new user')
        console.log('💡 Usage: node scripts/create-super-admin.js YOUR_PASSWORD')
        process.exit(1)
      }

      // Create user
      const { data: newUser, error: createError } = await supabase.auth.admin.createUser({
        email,
        password,
        email_confirm: true, // Auto-confirm email
      })

      if (createError) {
        console.error('❌ Error creating user:', createError.message)
        process.exit(1)
      }

      console.log('✅ User created successfully:', email)
      userId = newUser.user.id
    }

    // Add to platform_users as super_admin
    console.log('👑 Adding as super admin...')
    
    const { data, error } = await supabase
      .from('platform_users')
      .upsert({
        user_id: userId,
        role: 'super_admin'
      }, {
        onConflict: 'user_id'
      })
      .select()

    if (error) {
      console.error('❌ Error adding to platform_users:', error.message)
      process.exit(1)
    }

    console.log('✅ Success! alexkwitko@gmail.com is now a super admin')
    console.log('📧 Email:', email)
    console.log('🆔 User ID:', userId)
    console.log('🔑 You can now login at http://localhost:3000/login')

  } catch (error) {
    console.error('❌ Unexpected error:', error.message)
    process.exit(1)
  }
}

// Get password from command line or prompt
const password = process.argv[2]

if (password) {
  createSuperAdmin(password)
} else {
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout
  })

  rl.question('Enter password for alexkwitko@gmail.com: ', (password) => {
    rl.close()
    if (!password) {
      console.error('❌ Password cannot be empty')
      process.exit(1)
    }
    createSuperAdmin(password)
  })
}
