import mongoose  from "mongoose";
import dotenv from 'dotenv';

dotenv.config();


export const connectDB = async () => {
    const uri = process.env.DB_URI;
    if (!uri) {
        throw new Error('DB_URI environment variable is required');
    }

    await mongoose.connect(uri);
    console.log('MONGODB connected');
};



