import crypto from "crypto";
import os from "os";
import multer from "multer";

// Files only wait here until they are sent to Cloudinary. The system temp folder is the
// only writable location on Vercel, and unlike ./public it is not served to visitors.
const storage = multer.diskStorage({
    destination: function(req , file , cb){
        cb(null , os.tmpdir())
    },
    filename: function(req , file ,cb){
        cb(null , `hypermart-${crypto.randomUUID()}`);
    }
})


// Vercel refuses requests over about 4.5 MB, so a larger limit would not work there.
const MAX_IMAGE_MB = 4;

export const upload = multer({
    storage,
    limits: { fileSize: MAX_IMAGE_MB * 1024 * 1024 },
    fileFilter: (req, file, callback) => {
        if (!file.mimetype?.startsWith("image/")) {
            return callback(new Error("Only image files are allowed"));
        }
        return callback(null, true);
    }
});

export const uploadProductImages = (req, res, next) => {
    upload.array("images", 5)(req, res, (error) => {
        if (error?.code === "LIMIT_FILE_SIZE") {
            return res.status(413).json({ message: `Each image must be ${MAX_IMAGE_MB} MB or smaller.` });
        }
        if (error) {
            return res.status(400).json({
                message: error.message === "Only image files are allowed"
                    ? error.message
                    : "Unable to process product images. Select up to 5 image files."
            });
        }
        return next();
    });
};